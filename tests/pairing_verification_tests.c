#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <openssl/aes.h>
#include <openssl/bio.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/rsa.h>
#include <openssl/sha.h>
#include <openssl/x509.h>

#include "libgamestream/errors.h"
#include "libgamestream/hex_utils.h"
#include "libgamestream/http.h"
#include "libgamestream/mkcert.h"
#include "libgamestream/pairing.h"

X509* g_Cert = NULL;
EVP_PKEY* g_PrivateKey = NULL;
char* g_UniqueId = "0123456789abcdef";
char* g_CertHex = NULL;

typedef struct {
  int server_major;
  const char* server_pin;
  int rsa_bits;
  X509* cert;
  EVP_PKEY* pkey;
  unsigned char salt[16];
  unsigned char server_challenge[16];
  unsigned char server_secret[16];
  AES_KEY enc_key;
  AES_KEY dec_key;
  int saw_client_pairing_secret;
  int client_secret_valid;
  int unpair_calls;
  int tamper_host_signature;
} FakeHost;

static FakeHost g_Host;

static void bytes_to_hex_test(const unsigned char* in, char* out, size_t len) {
  for (size_t i = 0; i < len; i++) {
    sprintf(out + i * 2, "%02x", in[i]);
  }
  out[len * 2] = '\0';
}

static int parse_query_param(const char* url, const char* key, char* out, size_t out_size) {
  char needle[64];
  snprintf(needle, sizeof(needle), "%s=", key);
  const char* p = strstr(url, needle);
  if (!p) return 0;
  p += strlen(needle);
  const char* end = strchr(p, '&');
  size_t len = end ? (size_t)(end - p) : strlen(p);
  if (len >= out_size) return 0;
  memcpy(out, p, len);
  out[len] = '\0';
  return 1;
}

static X509* make_host_cert(int bits, EVP_PKEY** out_pkey) {
  EVP_PKEY* pk = EVP_PKEY_new();
  X509* x = X509_new();
  RSA* rsa = RSA_generate_key(bits, RSA_F4, NULL, NULL);
  assert(pk && x && rsa);
  assert(EVP_PKEY_assign_RSA(pk, rsa) == 1);
  assert(X509_set_version(x, 2) == 1);
  assert(ASN1_INTEGER_set(X509_get_serialNumber(x), 1) == 1);
  assert(X509_gmtime_adj(X509_getm_notBefore(x), 0) != NULL);
  assert(X509_gmtime_adj(X509_getm_notAfter(x), 86400) != NULL);
  assert(X509_set_pubkey(x, pk) == 1);
  X509_NAME* name = X509_get_subject_name(x);
  assert(X509_NAME_add_entry_by_txt(name, "CN", MBSTRING_ASC, (unsigned char*)"Sunshine", -1, -1, 0) == 1);
  assert(X509_set_issuer_name(x, name) == 1);
  assert(X509_sign(x, pk, EVP_sha256()) > 0);
  *out_pkey = pk;
  return x;
}

static void set_http_xml(PHTTP_DATA data, const char* xml) {
  free(data->memory);
  size_t len = strlen(xml);
  data->memory = malloc(len + 1);
  assert(data->memory != NULL);
  memcpy(data->memory, xml, len + 1);
  data->size = len;
  data->error = GS_OK;
}

// Mock libgamestream/http.c entry points for gs_pair / gs_unpair.
int http_request(const char* url, const char* ppkstr, PHTTP_REQUEST_CONTEXT context, PHTTP_DATA data) {
  (void)ppkstr;
  (void)context;
  if (strstr(url, "/unpair?")) {
    g_Host.unpair_calls++;
    set_http_xml(data, "<root status_code=\"200\"></root>");
    return GS_OK;
  }

  char param[8192];
  if (strstr(url, "phrase=getservercert")) {
    assert(parse_query_param(url, "salt", param, sizeof(param)));
    assert(gs_decode_hex_exact(param, strlen(param), g_Host.salt, 16) == GS_OK);

    unsigned char salt_pin[20];
    unsigned char key_hash[32];
    memcpy(salt_pin, g_Host.salt, 16);
    memcpy(salt_pin + 16, g_Host.server_pin, 4);
    if (g_Host.server_major >= 7) {
      SHA256(salt_pin, 20, key_hash);
    } else {
      SHA1(salt_pin, 20, key_hash);
    }
    AES_set_encrypt_key(key_hash, 128, &g_Host.enc_key);
    AES_set_decrypt_key(key_hash, 128, &g_Host.dec_key);

    BIO* bio = BIO_new(BIO_s_mem());
    assert(PEM_write_bio_X509(bio, g_Host.cert) == 1);
    BUF_MEM* mem = NULL;
    BIO_get_mem_ptr(bio, &mem);
    char cert_hex[8192];
    assert(mem->length * 2 + 1 < sizeof(cert_hex));
    bytes_to_hex_test((const unsigned char*)mem->data, cert_hex, mem->length);
    BIO_free(bio);

    char xml[9000];
    snprintf(xml, sizeof(xml), "<root status_code=\"200\"><paired>1</paired><plaincert>%s</plaincert></root>", cert_hex);
    set_http_xml(data, xml);
    return GS_OK;
  }

  if (parse_query_param(url, "clientchallenge", param, sizeof(param))) {
    unsigned char ch_enc[16], ch_plain[16];
    assert(gs_decode_hex_exact(param, strlen(param), ch_enc, 16) == GS_OK);
    AES_decrypt(ch_enc, ch_plain, &g_Host.dec_key);

    RAND_bytes(g_Host.server_challenge, 16);
    RAND_bytes(g_Host.server_secret, 16);

    const ASN1_BIT_STRING* sig = NULL;
    X509_get0_signature(&sig, NULL, g_Host.cert);
    assert(sig && sig->data && sig->length > 0);

    unsigned char hash_out[32];
    unsigned int hash_len = 0;
    EVP_MD_CTX* ctx = EVP_MD_CTX_create();
    assert(EVP_DigestInit_ex(ctx, g_Host.server_major >= 7 ? EVP_sha256() : EVP_sha1(), NULL) == 1);
    assert(EVP_DigestUpdate(ctx, ch_plain, 16) == 1);
    assert(EVP_DigestUpdate(ctx, sig->data, (size_t)sig->length) == 1);
    assert(EVP_DigestUpdate(ctx, g_Host.server_secret, 16) == 1);
    assert(EVP_DigestFinal_ex(ctx, hash_out, &hash_len) == 1);
    EVP_MD_CTX_destroy(ctx);

    unsigned char resp_plain[48];
    unsigned char resp_enc[48];
    memset(resp_plain, 0, sizeof(resp_plain));
    memcpy(resp_plain, hash_out, hash_len);
    memcpy(resp_plain + hash_len, g_Host.server_challenge, 16);
    for (int i = 0; i < 48; i += 16) {
      AES_encrypt(resp_plain + i, resp_enc + i, &g_Host.enc_key);
    }

    char resp_hex[97];
    bytes_to_hex_test(resp_enc, resp_hex, 48);
    char xml[512];
    snprintf(xml, sizeof(xml), "<root status_code=\"200\"><paired>1</paired><challengeresponse>%s</challengeresponse></root>", resp_hex);
    set_http_xml(data, xml);
    return GS_OK;
  }

  if (parse_query_param(url, "serverchallengeresp", param, sizeof(param))) {
    // Sign server_secret with host private key.
    EVP_MD_CTX* ctx = EVP_MD_CTX_create();
    size_t sig_len = 0;
    assert(EVP_DigestSignInit(ctx, NULL, EVP_sha256(), NULL, g_Host.pkey) == 1);
    assert(EVP_DigestSignUpdate(ctx, g_Host.server_secret, 16) == 1);
    assert(EVP_DigestSignFinal(ctx, NULL, &sig_len) == 1);
    unsigned char* sig_buf = malloc(sig_len);
    assert(sig_buf != NULL);
    assert(EVP_DigestSignFinal(ctx, sig_buf, &sig_len) == 1);
    EVP_MD_CTX_destroy(ctx);

    unsigned char secret_pkg[16 + 512];
    assert(sig_len <= 512);
    memcpy(secret_pkg, g_Host.server_secret, 16);
    memcpy(secret_pkg + 16, sig_buf, sig_len);
    if (g_Host.tamper_host_signature) {
      secret_pkg[16] ^= 0xff;
    }
    free(sig_buf);

    char pkg_hex[(16 + 512) * 2 + 1];
    bytes_to_hex_test(secret_pkg, pkg_hex, 16 + sig_len);
    char xml[2048];
    snprintf(xml, sizeof(xml), "<root status_code=\"200\"><paired>1</paired><pairingsecret>%s</pairingsecret></root>", pkg_hex);
    set_http_xml(data, xml);
    return GS_OK;
  }

  if (parse_query_param(url, "clientpairingsecret", param, sizeof(param))) {
    g_Host.saw_client_pairing_secret++;
    unsigned char pkg[16 + 256];
    assert(gs_decode_hex_exact(param, strlen(param), pkg, sizeof(pkg)) == GS_OK);
    EVP_PKEY* client_pub = X509_get_pubkey(g_Cert);
    EVP_MD_CTX* ctx = EVP_MD_CTX_create();
    int valid = EVP_DigestVerifyInit(ctx, NULL, EVP_sha256(), NULL, client_pub) == 1 &&
                EVP_DigestVerifyUpdate(ctx, pkg, 16) == 1 &&
                EVP_DigestVerifyFinal(ctx, pkg + 16, 256) > 0;
    EVP_MD_CTX_destroy(ctx);
    EVP_PKEY_free(client_pub);
    g_Host.client_secret_valid = valid;
    set_http_xml(data, valid ? "<root status_code=\"200\"><paired>1</paired></root>"
                             : "<root status_code=\"200\"><paired>0</paired></root>");
    return GS_OK;
  }

  return GS_FAILED;
}

static void run_pairing_case(int major_ver, int host_rsa_bits, const char* host_pin, const char* client_pin, int tamper_sig, int expect_rc) {
  memset(&g_Host, 0, sizeof(g_Host));
  g_Host.server_major = major_ver;
  g_Host.server_pin = host_pin;
  g_Host.rsa_bits = host_rsa_bits;
  g_Host.tamper_host_signature = tamper_sig;
  g_Host.cert = make_host_cert(host_rsa_bits, &g_Host.pkey);

  HTTP_REQUEST_CONTEXT req_ctx;
  http_request_context_init(&req_ctx, 3000, 0, 0, 0);
  char* ppk = NULL;
  int rc = gs_pair(major_ver, "127.0.0.1", 47989, client_pin, &req_ctx, &ppk);
  assert(rc == expect_rc);

  if (expect_rc == GS_OK) {
    assert(ppk != NULL);
    assert(strncmp(ppk, "sha256//", 8) == 0);
    assert(g_Host.saw_client_pairing_secret == 1);
    assert(g_Host.client_secret_valid == 1);
    free(ppk);
  } else if (expect_rc == GS_PIN_WRONG) {
    assert(ppk == NULL);
    // Client must abandon session with random invalid secret, never leaking its signed secret.
    assert(g_Host.saw_client_pairing_secret == 1);
    assert(g_Host.client_secret_valid == 0);
  } else {
    assert(ppk == NULL);
    assert(g_Host.saw_client_pairing_secret == 0);
  }

  X509_free(g_Host.cert);
  EVP_PKEY_free(g_Host.pkey);
}

int main(void) {
  CERT_KEY_PAIR client_pair = mkcert_generate();
  assert(client_pair.x509 && client_pair.pkey);
  g_Cert = client_pair.x509;
  g_PrivateKey = client_pair.pkey;

  BIO* bio = BIO_new(BIO_s_mem());
  assert(PEM_write_bio_X509(bio, g_Cert) == 1);
  BUF_MEM* mem = NULL;
  BIO_get_mem_ptr(bio, &mem);
  g_CertHex = malloc(mem->length * 2 + 1);
  assert(g_CertHex != NULL);
  bytes_to_hex_test((const unsigned char*)mem->data, g_CertHex, mem->length);
  BIO_free(bio);

  // 1. Valid SHA-256 (v7+) and SHA-1 (v5) pairing with 2048-bit host cert.
  run_pairing_case(7, 2048, "1234", "1234", 0, GS_OK);
  run_pairing_case(5, 2048, "4321", "4321", 0, GS_OK);

  // 2. Host with 4096-bit RSA cert (512-byte signature).
  run_pairing_case(7, 4096, "9876", "9876", 0, GS_OK);

  // 3. Wrong PIN must return GS_PIN_WRONG without sending a valid signed client secret.
  run_pairing_case(7, 2048, "1234", "9999", 0, GS_PIN_WRONG);

  // 4. Tampered host signature must fail without sending clientpairingsecret.
  run_pairing_case(7, 2048, "1234", "1234", 1, GS_FAILED);

  // 5. Invalid PIN length rejected immediately.
  run_pairing_case(7, 2048, "1234", "123", 0, GS_INVALID);

  free(g_CertHex);
  mkcert_free(client_pair);
  printf("pairing_verification_tests: PASS\n");
  return 0;
}

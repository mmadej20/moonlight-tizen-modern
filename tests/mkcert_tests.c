#include <assert.h>
#include <stdio.h>
#include <string.h>

#include <openssl/evp.h>
#include <openssl/x509.h>

#include "libgamestream/mkcert.h"

int main(void) {
  CERT_KEY_PAIR pair = mkcert_generate();
  assert(pair.x509 != NULL);
  assert(pair.pkey != NULL);

  // Version 3 (zero-indexed 2), serial 0, self-signed with SHA-256, RSA-2048.
  assert(X509_get_version(pair.x509) == 2);
  assert(ASN1_INTEGER_get(X509_get_serialNumber(pair.x509)) == 0);
  assert(EVP_PKEY_bits(pair.pkey) == 2048);
  assert(X509_verify(pair.x509, pair.pkey) == 1);

  X509_NAME* subject = X509_get_subject_name(pair.x509);
  assert(subject != NULL);
  char cn[64] = {0};
  int cn_len = X509_NAME_get_text_by_NID(subject, NID_commonName, cn, (int)sizeof(cn));
  assert(cn_len > 0);
  assert(strcmp(cn, "NVIDIA GameStream Client") == 0);

  mkcert_free(pair);

  // Freeing a NULL pair must be safe.
  CERT_KEY_PAIR empty = {NULL, NULL};
  mkcert_free(empty);

  printf("mkcert_tests: PASS\n");
  return 0;
}

#include "moonlight_wasm.hpp"

#include <http.h>
#include <errors.h>
#include <limits.h>
#include <string.h>

#include <mkcert.h>
#include <openssl/bio.h>
#include <openssl/pem.h>

#include <curl/curl.h>

X509* g_Cert;
EVP_PKEY* g_PrivateKey;
char* g_UniqueId;
char* g_CertHex;

MessageResult MoonlightInstance::MakeCert() {
  CERT_KEY_PAIR certKeyPair = mkcert_generate();
  if (!certKeyPair.x509 || !certKeyPair.pkey) {
    mkcert_free(certKeyPair);
    return MessageResult::Reject(emscripten::val("Certificate generation failed"));
  }

  BIO* bio = BIO_new(BIO_s_mem());
  if (!bio || PEM_write_bio_X509(bio, certKeyPair.x509) != 1) {
    BIO_free(bio);
    mkcert_free(certKeyPair);
    return MessageResult::Reject(emscripten::val("Certificate generation failed"));
  }

  BUF_MEM* mem = NULL;
  if (BIO_get_mem_ptr(bio, &mem) <= 0 || !mem || !mem->data || mem->length == 0) {
    BIO_free(bio);
    mkcert_free(certKeyPair);
    return MessageResult::Reject(emscripten::val("Certificate generation failed"));
  }

  std::string cert(mem->data, mem->length);

  BIO_free(bio);

  BIO* biokey = BIO_new(BIO_s_mem());
  if (!biokey || PEM_write_bio_PrivateKey(biokey, certKeyPair.pkey, NULL, NULL, 0, NULL, NULL) != 1 ||
      BIO_get_mem_ptr(biokey, &mem) <= 0 || !mem || !mem->data || mem->length == 0) {
    BIO_free(biokey);
    mkcert_free(certKeyPair);
    return MessageResult::Reject(emscripten::val("Certificate generation failed"));
  }

  std::string pkey(mem->data, mem->length);

  BIO_free(biokey);
  mkcert_free(certKeyPair);

  emscripten::val ret = emscripten::val::object();
  ret.set("cert", emscripten::val(cert));
  ret.set("privateKey", emscripten::val(pkey));

  return MessageResult::Resolve(ret);
}

LoadResult MoonlightInstance::LoadCert(const char* certStr, const char* keyStr) {
  if (!certStr || !keyStr) {
    return LoadResult::CertErr;
  }

  const size_t certLength = strlen(certStr);
  const size_t keyLength = strlen(keyStr);
  if (certLength > INT_MAX || keyLength > INT_MAX ||
      certLength > (((size_t)-1) - 1) / 2) {
    return LoadResult::CertErr;
  }
  BIO* bio = BIO_new_mem_buf(certStr, (int)certLength);
  if (!bio) {
    return LoadResult::CertErr;
  }

  X509* nextCert = PEM_read_bio_X509(bio, NULL, NULL, NULL);
  BIO_free_all(bio);
  if (!nextCert) {
    return LoadResult::CertErr;
  }

  bio = BIO_new_mem_buf(keyStr, (int)keyLength);
  if (!bio) {
    X509_free(nextCert);
    return LoadResult::PrivateKeyErr;
  }

  EVP_PKEY* nextPrivateKey = PEM_read_bio_PrivateKey(bio, NULL, NULL, NULL);
  BIO_free_all(bio);
  if (!nextPrivateKey) {
    X509_free(nextCert);
    return LoadResult::PrivateKeyErr;
  }

  // Convert the PEM cert to hex
  char* nextCertHex = reinterpret_cast<char*>(malloc((certLength * 2) + 1));
  if (!nextCertHex) {
    X509_free(nextCert);
    EVP_PKEY_free(nextPrivateKey);
    return LoadResult::CertErr;
  }

  for (size_t i = 0; i < certLength; i++) {
    sprintf(&nextCertHex[i * 2], "%02x", (unsigned char)certStr[i]);
  }
  nextCertHex[certLength * 2] = '\0';

  X509* previousCert = g_Cert;
  EVP_PKEY* previousPrivateKey = g_PrivateKey;
  char* previousCertHex = g_CertHex;
  g_Cert = nextCert;
  g_PrivateKey = nextPrivateKey;
  g_CertHex = nextCertHex;

  X509_free(previousCert);
  EVP_PKEY_free(previousPrivateKey);
  free(previousCertHex);

  return LoadResult::Success;
}

MessageResult MoonlightInstance::HttpInit(std::string cert, std::string privateKey, std::string myUniqueId) {
  LoadResult res = LoadResult::Success;
  res = LoadCert(cert.c_str(), privateKey.c_str());
  if (res == LoadResult::CertErr) {
    return MessageResult::Reject(emscripten::val(std::string("Error loading cert into memory")));
  } else if (res == LoadResult::PrivateKeyErr) {
    return MessageResult::Reject(emscripten::val(std::string("Error loading private key into memory")));
  }

  g_UniqueId = strdup(myUniqueId.c_str());

  curl_global_init(CURL_GLOBAL_DEFAULT);

  return MessageResult::Resolve();
}

void MoonlightInstance::OpenUrl_private(
    int callbackId, std::string url, std::string ppk, bool binaryResponse,
    std::shared_ptr<HTTP_REQUEST_CONTEXT> requestContext) {
  // For launch/resume requests, append the additional query parameters
  if (url.find("/launch?") != std::string::npos || url.find("/resume?") != std::string::npos) {
    url += LiGetLaunchUrlQueryParameters();
  }

  PHTTP_DATA data = http_create_data(
    binaryResponse ? HTTP_BINARY_MAX_BYTES : HTTP_TEXT_MAX_BYTES);
  int err;

  if (data == NULL) {
    PostPromiseMessage(callbackId, "reject", "Error when creating data buffer.");
    m_HttpRequests.Remove(callbackId);
    return;
  }

  err = http_request(url.c_str(), ppk.empty() ? NULL : ppk.c_str(),
                     requestContext.get(), data);
  // A slow request says where its time went (name lookup, connect, TLS, host, transfer), only with the path
  if (requestContext->timing_valid && ShouldLogHttpTiming(requestContext->timing_total_ms)) {
    ClLogMessage("HTTP request %s timing: %s (result %d)\n", HttpUrlPathForLog(url).c_str(),
                 DescribeHttpTiming(requestContext->timing_namelookup_ms, requestContext->timing_connect_ms,
                                    requestContext->timing_appconnect_ms, requestContext->timing_starttransfer_ms,
                                    requestContext->timing_total_ms).c_str(),
                 err);
  }
  if (err) {
    http_free_data(data);
    PostPromiseMessage(callbackId, "reject", std::to_string(err));
    m_HttpRequests.Remove(callbackId);
    return;
  }

  if (binaryResponse) {
    std::vector<uint8_t> response;
    response.resize(data->size);
    if (data->size != 0)
      memcpy(response.data(), data->memory, data->size);
    http_free_data(data);
    PostPromiseMessage(callbackId, "resolve", response);
  } else {
    std::string response{data->memory, data->size};
    http_free_data(data);
    PostPromiseMessage(callbackId, "resolve", response);
  }
  m_HttpRequests.Remove(callbackId);
}

void MoonlightInstance::PostUrl_private(
    int callbackId, std::string url, std::string ppk,
    std::shared_ptr<HTTP_REQUEST_CONTEXT> requestContext) {
  PHTTP_DATA data = http_create_data(HTTP_TEXT_MAX_BYTES);
  if (data == NULL) {
    PostPromiseMessage(callbackId, "reject", "Error when creating data buffer.");
    m_HttpRequests.Remove(callbackId);
    return;
  }

  int err = http_post_request(url.c_str(), ppk.empty() ? NULL : ppk.c_str(),
                              requestContext.get(), data);
  if (requestContext->timing_valid && ShouldLogHttpTiming(requestContext->timing_total_ms)) {
    ClLogMessage("HTTP POST %s timing: %s (result %d)\n", HttpUrlPathForLog(url).c_str(),
                 DescribeHttpTiming(requestContext->timing_namelookup_ms, requestContext->timing_connect_ms,
                                    requestContext->timing_appconnect_ms, requestContext->timing_starttransfer_ms,
                                    requestContext->timing_total_ms).c_str(),
                 err);
  }
  if (err) {
    http_free_data(data);
    PostPromiseMessage(callbackId, "reject", std::to_string(err));
    m_HttpRequests.Remove(callbackId);
    return;
  }

  std::string response{data->memory, data->size};
  http_free_data(data);
  PostPromiseMessage(callbackId, "resolve", response);
  m_HttpRequests.Remove(callbackId);
}

bool MoonlightInstance::PostHttpJob(std::string label, std::function<void()> job) {
  const auto queuedAt = std::chrono::steady_clock::now();
  const int queued = m_HttpQueueMetrics.Enqueued();
  const bool posted = m_Dispatcher.post_job(
    [this, label, queuedAt, queued, job]() {
      const auto startedAt = std::chrono::steady_clock::now();
      const int stillWaiting = m_HttpQueueMetrics.Started();
      const auto waited =
        std::chrono::duration_cast<std::chrono::milliseconds>(startedAt - queuedAt);
      if (HttpQueueMetrics::ShouldLogWait(waited)) {
        ClLogMessage("HTTP request %s waited %lld ms in the queue (%d queued with it, %d still waiting)\n",
                     label.c_str(), static_cast<long long>(waited.count()), queued, stillWaiting);
      }

      job();

      const auto ran = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - startedAt);
      if (HttpQueueMetrics::ShouldLogSlow(ran)) {
        ClLogMessage("HTTP request %s ran for %lld ms\n", label.c_str(), static_cast<long long>(ran.count()));
      }
    },
    false);
  if (!posted) {
    m_HttpQueueMetrics.Started();
  }
  return posted;
}

void MoonlightInstance::OpenUrl(int callbackId, std::string url,
                                std::string ppk, bool binaryResponse,
                                int timeoutMs) {
  auto requestContext = m_HttpRequests.Create(callbackId, HttpConnectTimeoutMs(timeoutMs), timeoutMs);
  if (!requestContext) {
    PostPromiseMessage(callbackId, "reject", "Duplicate HTTP callback ID.");
    return;
  }

  if (!PostHttpJob(
        HttpUrlPathForLog(url),
        [this, callbackId, url, ppk, binaryResponse, requestContext]() {
          OpenUrl_private(callbackId, url, ppk, binaryResponse, requestContext);
        })) {
    m_HttpRequests.Remove(callbackId);
    PostPromiseMessage(
      callbackId, "reject", "Request dispatcher is unavailable.");
  }
}

void MoonlightInstance::PostUrl(int callbackId, std::string url,
                                std::string ppk, int timeoutMs) {
  auto requestContext = m_HttpRequests.Create(callbackId, HttpConnectTimeoutMs(timeoutMs), timeoutMs);
  if (!requestContext) {
    PostPromiseMessage(callbackId, "reject", "Duplicate HTTP callback ID.");
    return;
  }

  if (!PostHttpJob(
        HttpUrlPathForLog(url),
        [this, callbackId, url, ppk, requestContext]() {
          PostUrl_private(callbackId, url, ppk, requestContext);
        })) {
    m_HttpRequests.Remove(callbackId);
    PostPromiseMessage(
      callbackId, "reject", "Request dispatcher is unavailable.");
  }
}

MessageResult makeCert() {
  return g_Instance->MakeCert();
}

MessageResult httpInit(std::string cert, std::string privateKey, std::string myUniqueId) {
  return g_Instance->HttpInit(cert, privateKey, myUniqueId);
}

void openUrl(int callbackId, std::string url, emscripten::val ppk,
             bool binaryResponse, int timeoutMs) {
  std::string ppkstr = "";
  if (ppk != emscripten::val::null()) {
    ppkstr = ppk.as<std::string>();
  }
  g_Instance->OpenUrl(callbackId, url, ppkstr, binaryResponse, timeoutMs);
}

void postUrl(int callbackId, std::string url, emscripten::val ppk, int timeoutMs) {
  std::string ppkstr = "";
  if (ppk != emscripten::val::null()) {
    ppkstr = ppk.as<std::string>();
  }
  g_Instance->PostUrl(callbackId, url, ppkstr, timeoutMs);
}

EMSCRIPTEN_BINDINGS(http) {
  emscripten::function("makeCert", &makeCert);
  emscripten::function("httpInit", &httpInit);
  emscripten::function("openUrl", &openUrl);
  emscripten::function("postUrl", &postUrl);
}

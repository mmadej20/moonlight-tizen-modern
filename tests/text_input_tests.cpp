#include "wasm/text_input.hpp"

#include <cassert>
#include <cstdio>
#include <fstream>
#include <string>

static std::string ReadFile(const char* path) {
  std::ifstream in(path);
  return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

int main() {
  // Valid ASCII and multibyte UTF-8
  assert(CheckTextInput("Hello, world! 123") == kTextInputOk);
  assert(CheckTextInput("Zażółć gęślą jaźń") == kTextInputOk);
  assert(CheckTextInput("日本語テスト") == kTextInputOk);
  assert(CheckTextInput("🎮🔥") == kTextInputOk);
  assert(CheckTextInput("\xC2\xA0") == kTextInputOk);           // U+00A0 NBSP
  assert(CheckTextInput("\xED\x9F\xBF") == kTextInputOk);       // U+D7FF
  assert(CheckTextInput("\xEE\x80\x80") == kTextInputOk);       // U+E000
  assert(CheckTextInput("\xF4\x8F\xBF\xBF") == kTextInputOk);   // U+10FFFF

  // Empty and length boundaries
  assert(CheckTextInput("") == kTextInputEmpty);
  assert(CheckTextInput(std::string(kTextInputMaxBytes, 'a')) == kTextInputOk);
  assert(CheckTextInput(std::string(kTextInputMaxBytes + 1, 'a')) == kTextInputTooLong);

  // Control characters: C0, DEL, C1
  assert(CheckTextInput(std::string(1, '\0')) == kTextInputInvalid);
  assert(CheckTextInput("a\tb") == kTextInputInvalid);
  assert(CheckTextInput("a\nb") == kTextInputInvalid);
  assert(CheckTextInput("a\rb") == kTextInputInvalid);
  assert(CheckTextInput(std::string(1, '\x1F')) == kTextInputInvalid);
  assert(CheckTextInput(std::string(1, '\x7F')) == kTextInputInvalid);
  assert(CheckTextInput("\xC2\x80") == kTextInputInvalid);      // U+0080
  assert(CheckTextInput("\xC2\x9F") == kTextInputInvalid);      // U+009F

  // Malformed UTF-8: overlong, surrogates, > U+10FFFF, truncated, continuation, forbidden bytes
  assert(CheckTextInput("\xC0\xAF") == kTextInputInvalid);      // overlong '/'
  assert(CheckTextInput("\xC1\xBF") == kTextInputInvalid);      // overlong 2-byte
  assert(CheckTextInput("\xE0\x80\xAF") == kTextInputInvalid);  // overlong 3-byte
  assert(CheckTextInput("\xE0\x9F\xBF") == kTextInputInvalid);  // overlong below U+0800
  assert(CheckTextInput("\xED\xA0\x80") == kTextInputInvalid);  // U+D800 surrogate
  assert(CheckTextInput("\xED\xBF\xBF") == kTextInputInvalid);  // U+DFFF surrogate
  assert(CheckTextInput("\xF0\x80\x80\xAF") == kTextInputInvalid); // overlong 4-byte
  assert(CheckTextInput("\xF0\x8F\xBF\xBF") == kTextInputInvalid); // overlong below U+10000
  assert(CheckTextInput("\xF4\x90\x80\x80") == kTextInputInvalid); // U+110000
  assert(CheckTextInput("\xF5\x80\x80\x80") == kTextInputInvalid);
  assert(CheckTextInput("\x80") == kTextInputInvalid);
  assert(CheckTextInput("\xC2") == kTextInputInvalid);
  assert(CheckTextInput("\xE2\x82") == kTextInputInvalid);
  assert(CheckTextInput("\xF0\x9F\x8E") == kTextInputInvalid);
  assert(CheckTextInput("\xFF") == kTextInputInvalid);

  // SendTextInput return-code mapping and whole-string delivery
  std::string sent;
  unsigned int sentLen = 0;
  int calls = 0;
  const int ok = SendTextInput("abc🎮", [&](const char* data, unsigned int len) {
    calls++;
    sent.assign(data, len);
    sentLen = len;
    return 0;
  });
  assert(ok == kTextInputOk && calls == 1 && sent == "abc🎮" && sentLen == 7);

  calls = 0;
  assert(SendTextInput("bad\ntext", [&](const char*, unsigned int) { calls++; return 0; }) == kTextInputInvalid);
  assert(calls == 0);
  assert(SendTextInput("ok", [](const char*, unsigned int) { return -2; }) == kTextInputNotStreaming);
  assert(SendTextInput("ok", [](const char*, unsigned int) { return -1; }) == kTextInputNotSent);
  assert(SendTextInput("ok", [](const char*, unsigned int) { return 3; }) == kTextInputNotSent);

  // Ensure sendText() never logs text, length, or bytes
  const std::string inputCpp = ReadFile("wasm/input.cpp");
  const size_t sendTextPos = inputCpp.find("int sendText(");
  assert(sendTextPos != std::string::npos);
  const size_t bindingsPos = inputCpp.find("EMSCRIPTEN_BINDINGS(input)", sendTextPos);
  assert(bindingsPos != std::string::npos);
  const std::string sendTextBody = inputCpp.substr(sendTextPos, bindingsPos - sendTextPos);
  assert(sendTextBody.find("ClLogMessage") == std::string::npos);
  assert(sendTextBody.find("printf") == std::string::npos);
  assert(sendTextBody.find("fprintf") == std::string::npos);
  assert(sendTextBody.find("cout") == std::string::npos);
  assert(sendTextBody.find("cerr") == std::string::npos);
  assert(sendTextBody.find("emscripten_log") == std::string::npos);
  assert(sendTextBody.find("PostToJs") == std::string::npos);
  assert(sendTextBody.find("DiagnosticLog") == std::string::npos);

  std::puts("text_input_tests: PASS");
  return 0;
}

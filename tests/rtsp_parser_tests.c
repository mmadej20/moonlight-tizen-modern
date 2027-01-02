#define _POSIX_C_SOURCE 200809L

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "moonlight-common-c/src/Platform.h"
#include "moonlight-common-c/src/Rtsp.h"

#define CHECK(cond) do { \
    if (!(cond)) { \
        fprintf(stderr, "CHECK FAILED at %s:%d: %s\n", __FILE__, __LINE__, #cond); \
        exit(1); \
    } \
} while (0)

CONNECTION_LISTENER_CALLBACKS ListenerCallbacks;

static void test_valid_response_and_case_insensitive_headers(void) {
    const char* raw =
        "RTSP/1.0 200 OK\r\n"
        "cseq: 42\r\n"
        "Session: DEADBEEF;timeout=90\r\n"
        "X-Custom-Header:   hello:world  \r\n"
        "\r\n"
        "v=0\r\na=test:1\r\n";

    RTSP_MESSAGE msg;
    CHECK(parseRtspMessage(&msg, (char*)raw, (int)strlen(raw)) == RTSP_ERROR_SUCCESS);
    CHECK(msg.type == TYPE_RESPONSE);
    CHECK(msg.message.response.statusCode == 200);
    CHECK(strcmp(msg.message.response.statusString, "OK") == 0);
    CHECK(msg.sequenceNumber == 42);
    CHECK(strcmp(getOptionContent(msg.options, "CSeq"), "42") == 0);
    CHECK(strcmp(getOptionContent(msg.options, "SESSION"), "DEADBEEF;timeout=90") == 0);
    CHECK(strcmp(getOptionContent(msg.options, "x-custom-header"), "hello:world") == 0);
    CHECK(msg.payload != NULL);
    CHECK(strcmp(msg.payload, "v=0\r\na=test:1\r\n") == 0);
    CHECK(msg.payloadLength == (int)strlen("v=0\r\na=test:1\r\n"));

    int serializedLen = 0;
    char* serialized = serializeRtspMessage(&msg, &serializedLen);
    CHECK(serialized != NULL);
    CHECK(serializedLen > 0);
    CHECK(serialized[serializedLen] == '\0');
    CHECK(strstr(serialized, "RTSP/1.0 200 OK\r\n") == serialized);
    CHECK(strstr(serialized, "v=0\r\na=test:1\r\n") != NULL);
    free(serialized);
    freeMessage(&msg);
}

static void test_valid_request_and_line_endings(void) {
    // Request message parses as TYPE_REQUEST so RtspConnection can reject it when expecting a response
    const char* req =
        "OPTIONS rtsp://192.0.2.1:48010 RTSP/1.0\r\n"
        "CSeq: 1\r\n"
        "\r\n";
    RTSP_MESSAGE msg;
    CHECK(parseRtspMessage(&msg, (char*)req, (int)strlen(req)) == RTSP_ERROR_SUCCESS);
    CHECK(msg.type == TYPE_REQUEST);
    CHECK(strcmp(msg.message.request.command, "OPTIONS") == 0);
    CHECK(strcmp(msg.message.request.target, "rtsp://192.0.2.1:48010") == 0);
    CHECK(msg.sequenceNumber == 1);
    freeMessage(&msg);

    // ENet response missing trailing CRLF
    const char* enetResp = "RTSP/1.0 200 OK\r\nCSeq: 2\r\n";
    CHECK(parseRtspMessage(&msg, (char*)enetResp, (int)strlen(enetResp)) == RTSP_ERROR_SUCCESS);
    CHECK(msg.type == TYPE_RESPONSE);
    CHECK(msg.sequenceNumber == 2);
    CHECK(msg.payload == NULL);
    freeMessage(&msg);

    // Bare LF line endings with payload
    const char* lfResp = "RTSP/1.0 200 OK\nCSeq: 3\n\npayload";
    CHECK(parseRtspMessage(&msg, (char*)lfResp, (int)strlen(lfResp)) == RTSP_ERROR_SUCCESS);
    CHECK(msg.sequenceNumber == 3);
    CHECK(msg.payload != NULL && strcmp(msg.payload, "payload") == 0);
    freeMessage(&msg);
}

static void test_malformed_messages_rejected(void) {
    RTSP_MESSAGE msg;

    CHECK(parseRtspMessage(&msg, (char*)"", 0) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 200 OK", 15) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/2.0 200 OK\r\nCSeq: 1\r\n\r\n", 28) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 0 OK\r\nCSeq: 1\r\n\r\n", 26) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 200x OK\r\nCSeq: 1\r\n\r\n", 29) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 -5 OK\r\nCSeq: 1\r\n\r\n", 27) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 200 OK\r\nBrokenHeaderNoColon\r\n\r\n", 40) == RTSP_ERROR_MALFORMED);
    CHECK(parseRtspMessage(&msg, (char*)"RTSP/1.0 200 OK\r\n : empty-name\r\n\r\n", 34) == RTSP_ERROR_MALFORMED);

    // Invalid CSeq leaves sequenceNumber == SEQ_INVALID
    const char* badCseq = "RTSP/1.0 200 OK\r\nCSeq: abc\r\n\r\n";
    CHECK(parseRtspMessage(&msg, (char*)badCseq, (int)strlen(badCseq)) == RTSP_ERROR_SUCCESS);
    CHECK(msg.sequenceNumber == SEQ_INVALID);
    freeMessage(&msg);
}

static void test_duplicate_option_replacement_has_no_leaks(void) {
    POPTION_ITEM head = NULL;

    POPTION_ITEM first = malloc(sizeof(OPTION_ITEM));
    CHECK(first != NULL);
    first->flags = FLAG_ALLOCATED_OPTION_FIELDS;
    first->option = strdup("Session");
    first->content = strdup("OLD");
    first->next = NULL;
    insertOption(&head, first);

    POPTION_ITEM second = malloc(sizeof(OPTION_ITEM));
    CHECK(second != NULL);
    second->flags = FLAG_ALLOCATED_OPTION_FIELDS;
    second->option = strdup("session");
    second->content = strdup("NEW");
    second->next = NULL;
    insertOption(&head, second);

    CHECK(strcmp(getOptionContent(head, "SESSION"), "NEW") == 0);
    CHECK(head->next == NULL);
    freeOptionList(head);
}

static void test_serialize_rejects_invalid_payload_length(void) {
    RTSP_MESSAGE msg;
    memset(&msg, 0, sizeof(msg));
    msg.type = TYPE_RESPONSE;
    msg.protocol = "RTSP/1.0";
    msg.message.response.statusCode = 200;
    msg.message.response.statusString = "OK";
    msg.payload = "abc";
    msg.payloadLength = -1;

    int outLen = 0;
    CHECK(serializeRtspMessage(&msg, &outLen) == NULL);
}

int main(void) {
    test_valid_response_and_case_insensitive_headers();
    test_valid_request_and_line_endings();
    test_malformed_messages_rejected();
    test_duplicate_option_replacement_has_no_leaks();
    test_serialize_rejects_invalid_payload_length();
    printf("rtsp_parser_tests: PASS\n");
    return 0;
}

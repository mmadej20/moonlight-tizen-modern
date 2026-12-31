#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "moonlight-common-c/src/SdpGenerator.c"
#include "moonlight-common-c/src/Misc.c"

#define CHECK(cond) do { \
    if (!(cond)) { \
        fprintf(stderr, "CHECK FAILED at %s:%d: %s\n", __FILE__, __LINE__, #cond); \
        exit(1); \
    } \
} while (0)

CONNECTION_LISTENER_CALLBACKS ListenerCallbacks;
struct sockaddr_storage RemoteAddr;
int AppVersionQuad[4];
STREAM_CONFIGURATION StreamConfig;
DECODER_RENDERER_CALLBACKS VideoCallbacks;
AUDIO_RENDERER_CALLBACKS AudioCallbacks;
int NegotiatedVideoFormat;
volatile bool ConnectionInterrupted;
bool ReferenceFrameInvalidationSupported;
bool HighQualitySurroundSupported;
bool HighQualitySurroundEnabled;
int AudioPacketDuration;
bool AudioEncryptionEnabled;
uint16_t RtspPortNumber;
uint16_t VideoPortNumber;
uint32_t SunshineFeatureFlags;
uint32_t EncryptionFeaturesSupported;
uint32_t EncryptionFeaturesRequested;
uint32_t EncryptionFeaturesEnabled;

bool PltSafeStrcpy(char* dest, size_t dest_size, const char* src) {
    if (strlen(src) >= dest_size) {
        dest[0] = 0;
        return false;
    }
    strcpy(dest, src);
    return true;
}

void addrToUrlSafeString(struct sockaddr_storage* addr, char* string, size_t stringLength) {
    (void)addr;
    snprintf(string, stringLength, "10.0.0.2");
}

int enet_host_service(ENetHost* host, ENetEvent* event, enet_uint32 timeout) {
    (void)host; (void)event; (void)timeout;
    return -1;
}
void enet_peer_disconnect_later(ENetPeer* peer, enet_uint32 data) { (void)peer; (void)data; }
void enet_peer_disconnect_now(ENetPeer* peer, enet_uint32 data) { (void)peer; (void)data; }
void enet_packet_destroy(ENetPacket* packet) { (void)packet; }
uint64_t PltGetMillis(void) { return 0; }
uint64_t PltGetMicroseconds(void) { return 0; }

static int find_attr(const char* payload, const char* name, char* value, size_t valueSize) {
    char key[96];
    snprintf(key, sizeof(key), "a=%s:", name);
    value[0] = '\0';
    int count = 0;
    for (const char* p = strstr(payload, key); p != NULL; p = strstr(p + 1, key)) {
        if (count++ == 0) {
            const char* text = p + strlen(key);
            size_t len = strcspn(text, " \r\n");
            if (len >= valueSize) {
                len = valueSize - 1;
            }
            memcpy(value, text, len);
            value[len] = '\0';
        }
    }
    return count;
}

static char* build_sdp(int streamingRemotely, bool disableVideoQos, bool disableAudioQos,
                       bool hostRfi, bool decoderRfi) {
    LiInitializeStreamConfiguration(&StreamConfig);
    StreamConfig.width = 3840;
    StreamConfig.height = 2160;
    StreamConfig.fps = 60;
    StreamConfig.bitrate = 75000;
    StreamConfig.packetSize = 1392;
    StreamConfig.streamingRemotely = streamingRemotely;
    StreamConfig.audioConfiguration = AUDIO_CONFIGURATION_STEREO;
    StreamConfig.disableVideoQos = disableVideoQos;
    StreamConfig.disableAudioQos = disableAudioQos;

    memset(&AudioCallbacks, 0, sizeof(AudioCallbacks));
    memset(&VideoCallbacks, 0, sizeof(VideoCallbacks));
    if (decoderRfi) {
        VideoCallbacks.capabilities = CAPABILITY_REFERENCE_FRAME_INVALIDATION_HEVC;
    }
    ReferenceFrameInvalidationSupported = hostRfi;

    AppVersionQuad[0] = 7;
    AppVersionQuad[1] = 1;
    AppVersionQuad[2] = 431;
    AppVersionQuad[3] = -1;
    NegotiatedVideoFormat = VIDEO_FORMAT_H265;
    VideoPortNumber = 47998;
    RemoteAddr.ss_family = AF_INET;

    int length = 0;
    char* payload = getSdpPayloadForStreamConfig(13, &length);
    CHECK(payload != NULL && length > 0);
    payload[length] = '\0';
    return payload;
}

static void assert_qos(int streamingRemotely, bool disableVideoQos, bool disableAudioQos,
                       const char* expectVideo, const char* expectAudio) {
    char* payload = build_sdp(streamingRemotely, disableVideoQos, disableAudioQos, false, false);
    char video[16], audio[16];
    CHECK(find_attr(payload, "x-nv-vqos[0].qosTrafficType", video, sizeof(video)) == 1);
    CHECK(find_attr(payload, "x-nv-aqos.qosTrafficType", audio, sizeof(audio)) == 1);
    CHECK(strcmp(video, expectVideo) == 0);
    CHECK(strcmp(audio, expectAudio) == 0);
    free(payload);
}

static void assert_ref_frames(bool hostRfi, bool decoderRfi, const char* expected) {
    char* payload = build_sdp(STREAM_CFG_LOCAL, false, false, hostRfi, decoderRfi);
    char refFrames[16];
    CHECK(find_attr(payload, "x-nv-video[0].maxNumReferenceFrames", refFrames, sizeof(refFrames)) == 1);
    CHECK(strcmp(refFrames, expected) == 0);
    CHECK(LiHostSupportsReferenceFrameInvalidation() == hostRfi);
    free(payload);
}

int main(void) {
    // LiInitializeStreamConfiguration defaults both QoS disable flags to false
    LiInitializeStreamConfiguration(&StreamConfig);
    CHECK(StreamConfig.disableVideoQos == false);
    CHECK(StreamConfig.disableAudioQos == false);

    // Local stream QoS combinations
    assert_qos(STREAM_CFG_LOCAL, false, false, "5", "4");
    assert_qos(STREAM_CFG_LOCAL, false, true,  "5", "0");
    assert_qos(STREAM_CFG_LOCAL, true,  false, "0", "4");
    assert_qos(STREAM_CFG_LOCAL, true,  true,  "0", "0");

    // Remote stream always disables QoS regardless of toggles
    assert_qos(STREAM_CFG_REMOTE, false, false, "0", "0");
    assert_qos(STREAM_CFG_REMOTE, true,  true,  "0", "0");

    // maxNumReferenceFrames is only "0" when BOTH host and decoder support RFI
    assert_ref_frames(false, false, "1");
    assert_ref_frames(false, true,  "1");
    assert_ref_frames(true,  false, "1");
    assert_ref_frames(true,  true,  "0");

    printf("sdp_qos_tests: PASS\n");
    return 0;
}

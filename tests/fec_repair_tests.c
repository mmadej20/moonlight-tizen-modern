#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "moonlight-common-c/reedsolomon/rs.h"

static void fill_pattern(unsigned char* buf, int size, unsigned int seed) {
    unsigned int x = seed;
    for (int i = 0; i < size; i++) {
        x = x * 1664525u + 1013904223u;
        buf[i] = (unsigned char)(x >> 24);
    }
}

static void test_reconstruct_case(int ds, int ps, int block_size, const int* drop_indices, int drop_count, bool custom_audio_matrix) {
    int total = ds + ps;
    reed_solomon* rs = reed_solomon_new(ds, ps);
    assert(rs != NULL);

    if (custom_audio_matrix) {
        const unsigned char parity[] = { 0x77, 0x40, 0x38, 0x0e, 0xc7, 0xa7, 0x0d, 0x6c };
        assert(ds == 4 && ps == 2);
        memcpy(rs->parity, parity, sizeof(parity));
    }

    unsigned char** shards = calloc((size_t)total, sizeof(unsigned char*));
    unsigned char** originals = calloc((size_t)ds, sizeof(unsigned char*));
    unsigned char* marks = calloc((size_t)total, sizeof(unsigned char));
    assert(shards && originals && marks);

    for (int i = 0; i < total; i++) {
        shards[i] = calloc((size_t)block_size, 1);
        assert(shards[i] != NULL);
        if (i < ds) {
            fill_pattern(shards[i], block_size, (unsigned int)(i * 97 + block_size * 13 + ds));
            originals[i] = malloc((size_t)block_size);
            assert(originals[i] != NULL);
            memcpy(originals[i], shards[i], (size_t)block_size);
        }
    }

    assert(reed_solomon_encode(rs, shards, total, block_size) == 0);

    for (int d = 0; d < drop_count; d++) {
        int idx = drop_indices[d];
        assert(idx >= 0 && idx < total);
        memset(shards[idx], 0xAA, (size_t)block_size);
        marks[idx] = 1;
    }

    int ret = reed_solomon_reconstruct(rs, shards, marks, total, block_size);
    assert(ret == 0);

    for (int i = 0; i < ds; i++) {
        assert(memcmp(shards[i], originals[i], (size_t)block_size) == 0);
    }

    for (int i = 0; i < total; i++) {
        free(shards[i]);
    }
    for (int i = 0; i < ds; i++) {
        free(originals[i]);
    }
    free(shards);
    free(originals);
    free(marks);
    reed_solomon_release(rs);
}

static void test_unrecoverable_and_invalid(void) {
    reed_solomon* rs = reed_solomon_new(8, 2);
    assert(rs != NULL);

    int total = 10;
    int block_size = 65;
    unsigned char* shards[10];
    unsigned char marks[10];
    memset(marks, 0, sizeof(marks));
    for (int i = 0; i < total; i++) {
        shards[i] = calloc((size_t)block_size, 1);
        assert(shards[i] != NULL);
        if (i < 8) {
            fill_pattern(shards[i], block_size, (unsigned int)(i + 10));
        }
    }
    assert(reed_solomon_encode(rs, shards, total, block_size) == 0);

    // Wrong nr_shards must fail without modifying buffers
    unsigned char sentinel[65];
    memset(sentinel, 0x55, sizeof(sentinel));
    memcpy(shards[0], sentinel, sizeof(sentinel));
    marks[0] = 1;
    assert(reed_solomon_reconstruct(rs, shards, marks, total - 1, block_size) == -1);
    assert(memcmp(shards[0], sentinel, sizeof(sentinel)) == 0);

    // Losing 3 data shards with only 2 parity shards must fail without touching buffers
    marks[1] = 1;
    marks[2] = 1;
    assert(reed_solomon_reconstruct(rs, shards, marks, total, block_size) == -1);
    assert(memcmp(shards[0], sentinel, sizeof(sentinel)) == 0);

    // Losing 0 data shards succeeds immediately
    memset(marks, 0, sizeof(marks));
    marks[8] = 1;
    marks[9] = 1;
    assert(reed_solomon_reconstruct(rs, shards, marks, total, block_size) == 0);

    for (int i = 0; i < total; i++) {
        free(shards[i]);
    }
    reed_solomon_release(rs);
}

int main(void) {
    reed_solomon_init();

    // Small shard counts (< 16 -> table path) including Audio FEC custom matrix
    const int drop_audio[] = { 0, 3 };
    test_reconstruct_case(4, 2, 120, drop_audio, 2, true);
    const int drop_small_odd[] = { 1, 5 };
    test_reconstruct_case(8, 3, 139, drop_small_odd, 2, false);

    // Large shard counts (>= 16 -> 4-byte sumOfProducts fast path) + tail bytes (size % 4 != 0)
    const int drop_large[] = { 0, 7, 15, 23, 25 }; // 4 lost data shards + 1 lost parity shard
    test_reconstruct_case(24, 6, 1392, drop_large, 5, false);
    test_reconstruct_case(24, 6, 1393, drop_large, 5, false);
    test_reconstruct_case(24, 6, 1395, drop_large, 5, false);

    // Bigger multi-round SUM_WORDS block (> 64 words = 256 bytes, e.g. 1408 bytes)
    const int drop_big[] = { 2, 19, 31, 47, 50, 52 };
    test_reconstruct_case(48, 10, 1407, drop_big, 6, false);

    test_unrecoverable_and_invalid();

    printf("fec_repair_tests: PASS\n");
    return 0;
}

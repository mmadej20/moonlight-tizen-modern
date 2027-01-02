#include <assert.h>
#include <stdio.h>

#include "moonlight-common-c/src/IdrRequestLimit.h"

int main(void) {
    // Window calculation and clamping
    assert(IdrLimitWindowMs(false, 10, 60) == IDR_LIMIT_MAX_WINDOW_MS);
    assert(IdrLimitWindowMs(true, 10, 0) == IDR_LIMIT_MAX_WINDOW_MS);
    assert(IdrLimitWindowMs(true, 1, 120) == IDR_LIMIT_MIN_WINDOW_MS);
    assert(IdrLimitWindowMs(true, 10, 60) == 54); // 20 + ceil(2000/60)=34 -> 54
    assert(IdrLimitWindowMs(true, 200, 60) == IDR_LIMIT_MAX_WINDOW_MS);

    // Storm suppression: first sends immediately, bursts within window are held and coalesced
    IDR_REQUEST_LIMIT limit;
    IdrLimitReset(&limit);

    assert(!IdrLimitOnRequest(&limit, 1000));
    uint32_t waitMs = 999;
    assert(IdrLimitNext(&limit, 1000, 60, &waitMs) == true);
    assert(waitMs == 0);
    assert(limit.sent == 1 && limit.held == 0);

    // Requests arriving while IDR is in flight are held
    assert(IdrLimitOnRequest(&limit, 1010) == true);
    assert(IdrLimitOnRequest(&limit, 1020) == true);
    assert(limit.held == 2);

    assert(IdrLimitNext(&limit, 1020, 60, &waitMs) == false);
    assert(waitMs == 40); // holdEndMs=1060, now=1020

    // If IDR never arrives before holdEndMs, one coalesced retry is sent
    assert(IdrLimitNext(&limit, 1060, 60, &waitMs) == true);
    assert(limit.sent == 2 && limit.held == 2);

    // When IDR frame arrives at 1100 (100 ms after firstSentMs=1000), it clears hold and updates answerMs
    assert(IdrLimitOnRequest(&limit, 1080) == true);
    IdrLimitOnIdrFrame(&limit, 1100);
    assert(limit.answerMs == 100);
    assert(limit.slowestAnswerMs == 100);
    assert(IdrLimitNext(&limit, 1100, 60, &waitMs) == false);
    assert(waitMs == 0);

    // Next request uses adaptive window: 100 + 100/4 = 125 ms (> base 60 ms)
    assert(IdrLimitOnRequest(&limit, 2000) == false);
    assert(IdrLimitNext(&limit, 2000, 60, &waitMs) == true);
    assert(limit.holdEndMs == 2125);

    // Unrelated IDR arriving > IDR_LIMIT_MAX_ANSWER_MS later does not overwrite slowestAnswerMs
    IdrLimitOnIdrFrame(&limit, 3500);
    assert(limit.slowestAnswerMs == 100);

    printf("idr_request_limit_tests: PASS\n");
    return 0;
}

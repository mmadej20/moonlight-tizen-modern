#define _GNU_SOURCE
#include "Platform.h"

#include <stdio.h>
#include <stdint.h>
#include <unistd.h>

#define CHECK(cond) do { \
  if (!(cond)) { \
    fprintf(stderr, "CHECK failed at line %d: %s\n", __LINE__, #cond); \
    return 1; \
  } \
} while (0)

/* Minimal stubs for initializePlatform()/cleanupPlatform() references in Platform.c */
int initializePlatformSockets(void) { return 0; }
void cleanupPlatformSockets(void) {}
int enet_initialize(void) { return 0; }
void enet_deinitialize(void) {}
void enterLowLatencyMode(void) {}
void exitLowLatencyMode(void) {}

int main(void) {
  uint64_t ms1 = PltGetMillis();
  uint64_t us1 = PltGetMicroseconds();
  uint64_t ms2 = PltGetMillis();

  /* PltGetMicroseconds() / 1000 shares clock and epoch with PltGetMillis() */
  CHECK(ms1 <= us1 / 1000);
  CHECK(us1 / 1000 <= ms2);

  /* Monotonic and advances over a 2 ms sleep */
  CHECK(usleep(2000) == 0);
  uint64_t us2 = PltGetMicroseconds();
  CHECK(us2 >= us1);
  CHECK(us2 - us1 >= 1000);

  uint64_t ms3 = PltGetMillis();
  CHECK(ms2 <= us2 / 1000);
  CHECK(us2 / 1000 <= ms3);

  /* Repeated consecutive reads never move backwards */
  uint64_t prev = us2;
  for (int i = 0; i < 100; i++) {
    uint64_t cur = PltGetMicroseconds();
    CHECK(cur >= prev);
    prev = cur;
  }

  printf("microseconds platform tests passed\n");
  return 0;
}

/*
 * Loaded by the runner as it starts in the container (server/cloud/box.ts, FRETBOARD_PRIVATE):
 * from then on the kernel lets no other program of the same user read this process's environment or
 * memory (/proc/<pid>/environ, /proc/<pid>/mem, ptrace), which is where the runner's token is.
 * A program it starts is an ordinary one again: the flag ends with exec.
 */
#include <sys/prctl.h>

/* The entry point Node looks for in an addon; it needs nothing of Node's. */
void *napi_register_module_v1(void *env, void *exports) {
  (void)env;
  prctl(PR_SET_DUMPABLE, 0, 0, 0, 0);
  return exports;
}

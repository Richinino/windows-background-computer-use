/** process.hrtime in microseconds, cut to 31 bits and never 0, so it fits a shared slot. Same clock in all threads and, on Windows, as QueryPerformanceCounter. */
export const micros = (): number => Number((process.hrtime.bigint() / 1000n) & 0x7fffffffn) || 1;

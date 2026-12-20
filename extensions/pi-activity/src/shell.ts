import { createLocalBashOperations } from "@earendil-works/pi-coding-agent";

const MAX_OUTPUT_BYTES = 16 * 1024;

export function runShell(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onOutput: () => void,
): { detail: () => string; finished: Promise<string> } {
  let tail = Buffer.alloc(0);
  const finished = createLocalBashOperations()
    .exec(command, cwd, {
      signal,
      onData(data) {
        const combined = Buffer.concat([tail, data]);
        tail = Buffer.from(combined.subarray(-MAX_OUTPUT_BYTES));
        onOutput();
      },
    })
    .then(
      ({ exitCode }) =>
        exitCode === null
          ? "Failed to run command"
          : `Exited with code ${exitCode}`,
      () => (signal.aborted ? "Cancelled" : "Failed to run command"),
    );

  return {
    detail: () => {
      // The byte limit can cut through a UTF-8 character at either edge.
      let start = 0;
      while (start < tail.length && ((tail[start] ?? 0) & 0xc0) === 0x80)
        start++;
      return new TextDecoder().decode(tail.subarray(start), { stream: true });
    },
    finished,
  };
}

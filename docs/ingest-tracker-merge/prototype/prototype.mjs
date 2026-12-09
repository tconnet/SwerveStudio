// PROTOTYPE ONLY: ingest ledger -> prototype_pipeline_state (Studio) mirror, and the combined view.
// Disposable. The contract it must meet is in eval.test.mjs. This file is the only one the
// autoresearch loop edits (see program.md).

// Studio side: the combined view served at GET /api/pipeline-prototype and /pipeline-prototype.
export async function readView() {
  return [];
}

// Mini side: CLI entry point.
async function main(argv) {
  const [command] = argv;
  if (command !== "sync") {
    console.error("usage: prototype.mjs sync --ledger <path> [--once]");
    return 2;
  }
  console.error("sync: not implemented");
  return 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

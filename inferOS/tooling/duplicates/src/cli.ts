#!/usr/bin/env node
// Loads the command inside a try block, because Node exits with 1 when an import fails, for example
// before dependencies are installed, and 1 would claim that duplicates were found.

try {
  const { deviceEnvironment, runCommand } = await import("./command.ts");
  process.exitCode = await runCommand(process.argv.slice(2), deviceEnvironment());
} catch (error) {
  console.error("inferOS-workflow-02-no-duplicates: incomplete, the tool could not start");
  console.error(error);
  process.exitCode = 2;
}

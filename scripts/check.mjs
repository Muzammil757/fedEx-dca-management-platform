// Pre-commit checks from CLAUDE.md: typecheck, lint, unit tests, build.
// Usage: npm run check
// Stops at the first failing step and exits with its code.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

// Build from a clean .next so a stale cache cannot hide or cause errors.
rmSync(".next", { recursive: true, force: true });

for (const step of ["typecheck", "lint", "test", "build"]) {
  console.log(`\n> check: ${step}`);
  const result = spawnSync("npm", ["run", step], { stdio: "inherit", shell: true });
  if (result.status !== 0) {
    console.error(`\ncheck: ${step} FAILED (exit ${result.status})`);
    process.exit(result.status ?? 1);
  }
}

console.log("\ncheck: typecheck, lint, test and build passed");

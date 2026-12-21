import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests (npm test). The engine is pure, so tests run in Node with no
// database. The "@" alias matches tsconfig.json paths.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // No test files exist until the engine tests land (Phase 4, step 5).
    passWithNoTests: true,
  },
});

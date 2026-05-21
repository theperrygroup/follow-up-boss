import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const tagsPath = fileURLToPath(
  new URL("../../packages/shared/src/tags.ts", import.meta.url),
);
const typesPath = fileURLToPath(
  new URL("../../packages/shared/src/types.ts", import.meta.url),
);
const indexPath = fileURLToPath(
  new URL("../../packages/shared/src/index.ts", import.meta.url),
);
const janusPath = fileURLToPath(
  new URL("../../packages/shared/src/janus.ts", import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@fub-isa\/shared\/tags$/, replacement: tagsPath },
      { find: /^@fub-isa\/shared\/types$/, replacement: typesPath },
      { find: /^@fub-isa\/shared\/janus$/, replacement: janusPath },
      { find: /^@fub-isa\/shared$/, replacement: indexPath },
    ],
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    globals: false,
    reporters: "default",
  },
});

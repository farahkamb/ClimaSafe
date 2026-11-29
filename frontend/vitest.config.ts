import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ['./src/tests/setup.ts'],
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
      clearMocks: true,
      restoreMocks: true,
      testTimeout: 20000,
      pool: "threads",
      maxWorkers: 2,
    },
  }),
);

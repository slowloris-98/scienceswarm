import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  collectOllamaModelPayload,
  copyOllamaModelPayload,
  prepareDesktopOfflineRuntime,
  resolveOllamaManifestRelativePath,
} from "../../scripts/prepare-desktop-offline-runtime.mjs";

function writeFakeOllamaModel(modelsRoot: string) {
  const manifestDir = path.join(modelsRoot, "manifests", "registry.ollama.ai", "library", "gemma4");
  mkdirSync(path.join(modelsRoot, "blobs"), { recursive: true });
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(path.join(modelsRoot, "blobs", "sha256-config"), "config");
  writeFileSync(path.join(modelsRoot, "blobs", "sha256-layer"), "layer");
  writeFileSync(path.join(manifestDir, "e4b"), JSON.stringify({
    config: { digest: "sha256:config" },
    layers: [{ digest: "sha256:layer" }],
  }));
}

describe("prepare-desktop-offline-runtime", () => {
  it("resolves Ollama library model manifests", () => {
    expect(resolveOllamaManifestRelativePath("gemma4:e4b")).toBe(
      path.join("manifests", "registry.ollama.ai", "library", "gemma4", "e4b"),
    );
  });

  it("collects the selected model blobs and local aliases", () => {
    const root = path.join(tmpdir(), `scienceswarm-offline-runtime-${Date.now()}`);
    const modelsRoot = path.join(root, "models");
    const destinationRoot = path.join(root, "payload", "ollama-models");
    try {
      const manifestDir = path.join(modelsRoot, "manifests", "registry.ollama.ai", "library", "gemma4");
      writeFakeOllamaModel(modelsRoot);
      writeFileSync(path.join(manifestDir, "latest"), JSON.stringify({
        config: { digest: "sha256:config" },
        layers: [{ digest: "sha256:layer" }],
      }));
      writeFileSync(path.join(manifestDir, "other"), JSON.stringify({
        config: { digest: "sha256:other" },
        layers: [],
      }));

      const payload = collectOllamaModelPayload({ model: "gemma4:e4b", modelsRoot });
      expect(payload.manifests).toEqual([
        path.join("manifests", "registry.ollama.ai", "library", "gemma4", "e4b"),
        path.join("manifests", "registry.ollama.ai", "library", "gemma4", "latest"),
      ]);
      expect(payload.blobs).toEqual([
        path.join("blobs", "sha256-config"),
        path.join("blobs", "sha256-layer"),
      ]);

      copyOllamaModelPayload(payload, modelsRoot, destinationRoot);
      expect(existsSync(path.join(destinationRoot, "blobs", "sha256-config"))).toBe(true);
      expect(
        existsSync(path.join(destinationRoot, "manifests", "registry.ollama.ai", "library", "gemma4", "latest")),
      ).toBe(true);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("fails offline packaging when the OpenHands image is missing locally", () => {
    const root = path.join(tmpdir(), `scienceswarm-offline-runtime-missing-image-${Date.now()}`);
    try {
      const modelsRoot = path.join(root, "models");
      const dockerBin = path.join(root, "docker-missing.sh");
      writeFakeOllamaModel(modelsRoot);
      writeFileSync(dockerBin, "#!/bin/sh\nexit 1\n");
      chmodSync(dockerBin, 0o755);

      expect(() => prepareDesktopOfflineRuntime({
        env: { DOCKER: dockerBin },
        model: "gemma4:e4b",
        modelsRoot,
        outputDir: path.join(root, "payload"),
      })).toThrow("Required OpenHands Docker image is not present locally");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

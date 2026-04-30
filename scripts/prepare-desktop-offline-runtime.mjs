#!/usr/bin/env node

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

export const DEFAULT_OFFLINE_RUNTIME_DIR = ".desktop-package/offline-runtime-payload";
export const DEFAULT_OPENHANDS_IMAGE =
  "docker.openhands.dev/openhands/openhands@sha256:5c0dc26f467bf8e47a6e76308edb7a30af4084b17e23a3460b5467008b12111b";

function truthy(value) {
  return /^(1|true|yes|on)$/i.test(String(value ?? "").trim());
}

function normalizeModelName(model) {
  return model.replace(/^ollama\//, "").replace(/^openai\//, "");
}

export function resolveOfflineRuntimeOutputDir(env = process.env, root = projectRoot) {
  return path.resolve(
    root,
    env.SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR || DEFAULT_OFFLINE_RUNTIME_DIR,
  );
}

export function resolveOllamaManifestRelativePath(model) {
  const normalized = normalizeModelName(model);
  const [namePart, tagPart = "latest"] = normalized.split(":");
  const nameSegments = namePart.includes("/")
    ? namePart.split("/")
    : ["registry.ollama.ai", "library", namePart];
  return path.join("manifests", ...nameSegments, tagPart);
}

function blobPathForDigest(modelsRoot, digest) {
  return path.join(modelsRoot, "blobs", digest.replace(":", "-"));
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function copyFilePreservingRelative(sourceRoot, destinationRoot, relativePath) {
  const source = path.join(sourceRoot, relativePath);
  const destination = path.join(destinationRoot, relativePath);
  if (!existsSync(source)) {
    throw new Error(`Required offline runtime input is missing: ${source}`);
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { force: true, recursive: false });
}

/**
 * @param {{ model: string, modelsRoot?: string }} [options]
 */
export function collectOllamaModelPayload({
  model,
  modelsRoot = process.env.OLLAMA_MODELS || path.join(homedir(), ".ollama", "models"),
} = {}) {
  if (!model) throw new Error("model is required");
  const manifestRelativePath = resolveOllamaManifestRelativePath(model);
  const manifestPath = path.join(modelsRoot, manifestRelativePath);
  if (!existsSync(manifestPath)) {
    throw new Error(`Ollama model manifest is missing for ${model}: ${manifestPath}`);
  }

  const manifest = readJson(manifestPath);
  const digests = new Set([
    manifest.config?.digest,
    ...(Array.isArray(manifest.layers) ? manifest.layers.map((layer) => layer?.digest) : []),
  ].filter(Boolean));
  const manifestRelatives = new Set([manifestRelativePath]);
  const manifestsRoot = path.join(modelsRoot, "manifests");

  // Preserve aliases already present locally, e.g. gemma4:e4b and gemma4:latest.
  const pending = [manifestsRoot];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    if (!existsSync(current)) continue;
    for (const name of readdirSync(current)) {
      const entry = path.join(current, name);
      try {
        if (lstatSync(entry).isDirectory()) {
          pending.push(entry);
          continue;
        }
        const candidate = readJson(entry);
        if (candidate.config?.digest === manifest.config?.digest) {
          manifestRelatives.add(path.relative(modelsRoot, entry));
        }
      } catch {
        // Ignore unrelated or malformed local manifests.
      }
    }
  }

  const blobRelatives = [...digests].map((digest) =>
    path.relative(modelsRoot, blobPathForDigest(modelsRoot, digest))
  );

  return {
    model: normalizeModelName(model),
    manifests: [...manifestRelatives].sort(),
    blobs: blobRelatives.sort(),
  };
}

export function copyOllamaModelPayload(payload, modelsRoot, destinationRoot) {
  for (const relativePath of [...payload.manifests, ...payload.blobs]) {
    copyFilePreservingRelative(modelsRoot, destinationRoot, relativePath);
  }
}

function copyAppIfPresent(sourcePath, destinationRoot) {
  if (!sourcePath || !existsSync(sourcePath)) return null;
  const destination = path.join(destinationRoot, path.basename(sourcePath));
  rmSync(destination, { force: true, recursive: true });
  cpSync(sourcePath, destination, { force: true, recursive: true });
  return path.relative(destinationRoot, destination);
}

function copyRequiredApp({ appName, sourcePath, destinationRoot, skipEnvName }) {
  if (!sourcePath || !existsSync(sourcePath)) {
    throw new Error(
      `Required ${appName} is missing for the offline DMG: ${sourcePath}. `
      + `Install it before building, set its *_APP_PATH override, or set ${skipEnvName}=1 `
      + "to intentionally build without that app.",
    );
  }
  return copyAppIfPresent(sourcePath, destinationRoot);
}

function saveDockerImage({ image, outputPath, docker = process.env.DOCKER || "docker" }) {
  const inspect = spawnSync(docker, ["image", "inspect", image], { encoding: "utf8" });
  if (inspect.status !== 0) {
    throw new Error(
      `Required OpenHands Docker image is not present locally: ${image}. `
      + "Pull it before building the offline DMG, or set "
      + "SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OPENHANDS_IMAGE=1 to build without it.",
    );
  }
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const save = spawnSync(docker, ["save", "-o", outputPath, image], { encoding: "utf8" });
  if (save.status !== 0) {
    throw new Error(`docker save failed: ${(save.stderr || save.stdout || "").trim()}`);
  }
  return { saved: true, path: outputPath };
}

export function prepareDesktopOfflineRuntime(options = {}) {
  const env = options.env || process.env;
  const outputDir = options.outputDir || resolveOfflineRuntimeOutputDir(env, options.root || projectRoot);
  const model = normalizeModelName(
    options.model || env.OLLAMA_MODEL || env.SCIENCESWARM_DEFAULT_OLLAMA_MODEL || "gemma4:e4b",
  );
  const openHandsImage = options.openHandsImage || env.OPENHANDS_IMAGE || DEFAULT_OPENHANDS_IMAGE;
  const modelsRoot = options.modelsRoot || env.OLLAMA_MODELS || path.join(homedir(), ".ollama", "models");

  rmSync(outputDir, { force: true, recursive: true });
  mkdirSync(outputDir, { recursive: true });

  const ollamaModelsDir = path.join(outputDir, "ollama-models");
  const modelPayload = collectOllamaModelPayload({ model, modelsRoot });
  copyOllamaModelPayload(modelPayload, modelsRoot, ollamaModelsDir);

  const appsDir = path.join(outputDir, "apps");
  mkdirSync(appsDir, { recursive: true });
  const apps = {};
  if (process.platform === "darwin") {
    if (!truthy(env.SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OLLAMA_APP)) {
      apps.ollama = copyRequiredApp({
        appName: "Ollama.app",
        sourcePath: env.OLLAMA_APP_PATH || "/Applications/Ollama.app",
        destinationRoot: appsDir,
        skipEnvName: "SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OLLAMA_APP",
      });
    }
    if (
      !truthy(env.SCIENCESWARM_DESKTOP_OFFLINE_SKIP_DOCKER_APP)
      && !truthy(env.SCIENCESWARM_DESKTOP_OFFLINE_EXCLUDE_DOCKER_APP)
    ) {
      apps.docker = copyRequiredApp({
        appName: "Docker.app",
        sourcePath: env.DOCKER_APP_PATH || "/Applications/Docker.app",
        destinationRoot: appsDir,
        skipEnvName: "SCIENCESWARM_DESKTOP_OFFLINE_SKIP_DOCKER_APP",
      });
    }
  }

  let dockerImage = { image: openHandsImage, tar: null, skipped: null };
  if (!truthy(env.SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OPENHANDS_IMAGE)) {
    const outputPath = path.join(outputDir, "docker-images", "openhands.tar");
    const result = saveDockerImage({
      image: openHandsImage,
      outputPath,
      docker: env.DOCKER || "docker",
    });
    dockerImage = {
      image: openHandsImage,
      tar: result.saved ? path.relative(outputDir, outputPath) : null,
      skipped: result.saved ? null : result.reason,
    };
  }

  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    model,
    ollamaModels: {
      root: "ollama-models",
      manifests: modelPayload.manifests,
      blobs: modelPayload.blobs,
    },
    dockerImage,
    apps,
  };
  writeFileSync(path.join(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { outputDir, manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outputDir, manifest } = prepareDesktopOfflineRuntime();
  console.log(`Prepared offline desktop runtime payload at ${outputDir}`);
  console.log(`Included Ollama model ${manifest.model}`);
  if (manifest.dockerImage.tar) {
    console.log(`Included OpenHands image archive ${manifest.dockerImage.tar}`);
  } else if (manifest.dockerImage.skipped) {
    console.log(`OpenHands image archive skipped: ${manifest.dockerImage.skipped}`);
  }
}

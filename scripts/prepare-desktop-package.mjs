#!/usr/bin/env node

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isTruthyEnvValue } from "./check-desktop-signing-env.mjs";
import { isForbiddenDesktopPackageRelativePath } from "./desktop-package-policy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

export const DESKTOP_PACKAGE_APP_DIR = ".desktop-package/app";
export const DESKTOP_OFFLINE_RUNTIME_DESTINATION = "desktop/offline-runtime";
const DESKTOP_LOCAL_RUNTIME_EXCLUDES = new Set([
  "!desktop/ollama-models/**",
  "!desktop/**/*.gguf",
  "!desktop/**/blobs/**",
  "!desktop/**/manifests/**",
]);
export const DESKTOP_PACKAGE_SCRIPT_INPUTS = [
  "start-standalone.mjs",
  "install-runtime-prereqs.sh",
  "install-desktop-runtime-prereqs.sh",
];
export const DESKTOP_PACKAGE_RUNTIME_DEPENDENCIES = ["gbrain"];

export function shouldMarkDesktopPackageScriptExecutable(scriptName) {
  return scriptName.endsWith(".sh");
}

export function resolveDesktopPackageAppDir(root = projectRoot) {
  return path.join(root, DESKTOP_PACKAGE_APP_DIR);
}

export function createDesktopPackageManifest(rootPackage, options = {}) {
  return {
    name: rootPackage.name,
    version: rootPackage.version,
    description: rootPackage.description,
    license: rootPackage.license,
    author: rootPackage.author,
    main: "desktop/main.mjs",
    build: createDesktopPackageBuildConfig(rootPackage.build, options),
  };
}

function appendArtifactFlavor(artifactName, artifactFlavor) {
  if (!artifactName || !artifactFlavor) {
    return artifactName;
  }
  return artifactName.replace(/\.\$\{ext\}$/, `-${artifactFlavor}.${"${ext}"}`);
}

function withArtifactFlavor(targetConfig, artifactFlavor) {
  if (!targetConfig || typeof targetConfig !== "object") {
    return targetConfig;
  }
  return {
    ...targetConfig,
    artifactName: appendArtifactFlavor(targetConfig.artifactName, artifactFlavor),
  };
}

function createMacBuildConfig(targetConfig, options = {}) {
  const macConfig = withArtifactFlavor(targetConfig, options.artifactFlavor || "");
  if (!options.disableMacSigning) {
    return macConfig;
  }
  return {
    ...(macConfig || {}),
    identity: null,
  };
}

function createDesktopPackageFilePatterns(files, options = {}) {
  if (!Array.isArray(files)) {
    return files;
  }
  if (!options.includeOfflineRuntime) {
    return files;
  }
  // The normal lightweight package keeps broad guards against local model
  // caches. Offline packages intentionally carry model blobs under
  // desktop/offline-runtime, and the verifier still blocks accidental caches.
  return files.filter((pattern) => !DESKTOP_LOCAL_RUNTIME_EXCLUDES.has(pattern));
}

export function createDesktopPackageBuildConfig(rootBuild = {}, options = {}) {
  const { directories = {}, ...buildConfig } = rootBuild;
  const { app: _app, ...safeDirectories } = directories;
  const artifactFlavor = options.artifactFlavor || "";
  const files = createDesktopPackageFilePatterns(buildConfig.files, options);

  return {
    ...buildConfig,
    ...(files ? { files } : {}),
    asarUnpack: [
      ...new Set([
        ...(Array.isArray(buildConfig.asarUnpack) ? buildConfig.asarUnpack : []),
        ...(options.includeOfflineRuntime ? ["desktop/offline-runtime/**"] : []),
      ]),
    ],
    ...(buildConfig.mac || options.disableMacSigning
      ? { mac: createMacBuildConfig(buildConfig.mac, options) }
      : {}),
    ...(buildConfig.win ? { win: withArtifactFlavor(buildConfig.win, artifactFlavor) } : {}),
    ...(buildConfig.linux ? { linux: withArtifactFlavor(buildConfig.linux, artifactFlavor) } : {}),
    directories: {
      ...safeDirectories,
      buildResources: "../../desktop/build",
      output: "../../dist",
    },
  };
}

function copyTree(sourcePath, destinationPath, options = {}) {
  if (!existsSync(sourcePath)) {
    throw new Error(`Required desktop package input is missing: ${sourcePath}`);
  }

  mkdirSync(path.dirname(destinationPath), { recursive: true });
  cpSync(sourcePath, destinationPath, {
    recursive: true,
    force: true,
    filter: options.filter,
  });
}

export function shouldCopyRuntimeDependencyPath(sourcePath, dependencyRoot) {
  const relativePath = path.relative(dependencyRoot, sourcePath).split(path.sep).join("/");
  if (!relativePath || relativePath === ".") {
    return true;
  }
  return !(
    relativePath === "node_modules/.bin"
    || relativePath.startsWith("node_modules/.bin/")
    || relativePath.includes("/node_modules/.bin/")
  );
}

function stageRuntimeDependency(root, packageDir, packageName) {
  const sourcePath = path.join(root, "node_modules", packageName);
  const standaloneRoot = path.join(packageDir, ".next", "standalone");
  const dependencyRoot = sourcePath;
  const destinationPath = path.join(standaloneRoot, "node_modules", packageName);
  copyTree(sourcePath, destinationPath, {
    filter: (sourcePath) => {
      const stagedPath = path.join(
        destinationPath,
        path.relative(dependencyRoot, sourcePath),
      );
      return shouldCopyRuntimeDependencyPath(sourcePath, dependencyRoot)
        && shouldCopyStandalonePackagePath(stagedPath, standaloneRoot);
    },
  });

  const packageJsonPath = path.join(destinationPath, "package.json");
  const dependencyPackage = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
  const binEntries = typeof dependencyPackage.bin === "string"
    ? { [packageName]: dependencyPackage.bin }
    : dependencyPackage.bin ?? {};
  const binDir = path.join(standaloneRoot, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  for (const [binName, binTarget] of Object.entries(binEntries)) {
    if (typeof binTarget !== "string" || !binName) {
      continue;
    }
    const binPath = path.join(binDir, binName);
    const cmdPath = path.join(binDir, `${binName}.cmd`);
    rmSync(binPath, { force: true });
    rmSync(cmdPath, { force: true });
    writeFileSync(
      binPath,
      `#!/bin/sh\nexec "$(dirname "$0")/../${packageName}/${binTarget}" "$@"\n`,
    );
    chmodSync(binPath, 0o755);
    writeFileSync(
      cmdPath,
      `@ECHO off\r\nSETLOCAL\r\nbun "%~dp0\\..\\${packageName}\\${binTarget.split("/").join("\\")}" %*\r\n`,
    );
  }
}

export function shouldCopyDesktopShellPath(sourcePath, desktopRoot) {
  const relativePath = path.relative(desktopRoot, sourcePath).split(path.sep).join("/");
  if (!relativePath || relativePath === ".") {
    return true;
  }

  return !(
    relativePath === "ollama-models"
    || relativePath.startsWith("ollama-models/")
    || relativePath.endsWith(".gguf")
    || relativePath.includes("/blobs/")
    || relativePath.includes("/manifests/")
  );
}

export function resolveDesktopOfflineRuntimeSource(root = projectRoot, env = process.env) {
  const source = env.SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR?.trim();
  if (!source) return null;
  const resolved = path.resolve(root, source);
  return existsSync(path.join(resolved, "manifest.json")) ? resolved : null;
}

export const isTruthyDesktopPackageEnvValue = isTruthyEnvValue;

export function shouldDisableMacSigningForOfflineRuntime(offlineRuntimeSource, env = process.env) {
  return Boolean(offlineRuntimeSource)
    && !isTruthyDesktopPackageEnvValue(env.SCIENCESWARM_DESKTOP_SIGN_OFFLINE_RUNTIME);
}

export function shouldCopyStandalonePackagePath(sourcePath, standaloneRoot) {
  const relativePath = path.relative(standaloneRoot, sourcePath).split(path.sep).join("/");
  if (!relativePath || relativePath === ".") {
    return true;
  }

  return !isForbiddenDesktopPackageRelativePath(relativePath, { standaloneRoot: true });
}

export function prepareDesktopPackage(root = projectRoot, options = {}) {
  const env = options.env || process.env;
  const packageDir = resolveDesktopPackageAppDir(root);
  const desktopRoot = path.join(root, "desktop");
  const rootPackagePath = path.join(root, "package.json");
  const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf-8"));

  rmSync(packageDir, { force: true, recursive: true });
  mkdirSync(packageDir, { recursive: true });

  copyTree(
    path.join(root, ".next", "standalone"),
    path.join(packageDir, ".next", "standalone"),
    {
      filter: (sourcePath) => shouldCopyStandalonePackagePath(
        sourcePath,
        path.join(root, ".next", "standalone"),
      ),
    },
  );
  copyTree(
    path.join(root, "package-lock.json"),
    path.join(packageDir, ".next", "standalone", "package-lock.json"),
  );
  copyTree(desktopRoot, path.join(packageDir, "desktop"), {
    filter: (sourcePath) => shouldCopyDesktopShellPath(sourcePath, desktopRoot),
  });
  const offlineRuntimeSource = resolveDesktopOfflineRuntimeSource(root, env);
  if (offlineRuntimeSource) {
    copyTree(
      offlineRuntimeSource,
      path.join(packageDir, DESKTOP_OFFLINE_RUNTIME_DESTINATION),
    );
  }
  for (const packageName of DESKTOP_PACKAGE_RUNTIME_DEPENDENCIES) {
    stageRuntimeDependency(root, packageDir, packageName);
  }
  for (const scriptName of DESKTOP_PACKAGE_SCRIPT_INPUTS) {
    const stagedScriptPath = path.join(packageDir, "scripts", scriptName);
    copyTree(
      path.join(root, "scripts", scriptName),
      stagedScriptPath,
    );
    if (shouldMarkDesktopPackageScriptExecutable(scriptName)) {
      chmodSync(stagedScriptPath, 0o755);
    }
  }

  writeFileSync(
    path.join(packageDir, "package.json"),
    `${JSON.stringify(createDesktopPackageManifest(rootPackage, {
      artifactFlavor: env.SCIENCESWARM_DESKTOP_PACKAGE_FLAVOR || "",
      includeOfflineRuntime: Boolean(offlineRuntimeSource),
      disableMacSigning: shouldDisableMacSigningForOfflineRuntime(offlineRuntimeSource, env),
    }), null, 2)}\n`,
  );

  return { packageDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { packageDir } = prepareDesktopPackage();
  console.log(`Prepared desktop package app at ${packageDir}`);
}

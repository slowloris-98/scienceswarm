import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export function offlineRuntimeOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|yes|on)$/i.test(env.SCIENCESWARM_DESKTOP_OFFLINE_ONLY ?? "");
}

export function resolveOfflineRuntimeDir(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const configured = env.SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR?.trim();
  if (!configured) return null;
  return existsSync(path.join(configured, "manifest.json")) ? configured : null;
}

export function resolveBundledAppPath(
  appName: "Docker.app" | "Ollama.app",
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const root = resolveOfflineRuntimeDir(env);
  if (!root) return null;
  const appPath = path.join(root, "apps", appName);
  return existsSync(appPath) ? appPath : null;
}

export function installBundledMacApp(
  appName: "Docker.app" | "Ollama.app",
  env: NodeJS.ProcessEnv = process.env,
): { installed: boolean; path?: string; error?: string } {
  if (process.platform !== "darwin") return { installed: false };
  const source = resolveBundledAppPath(appName, env);
  if (!source) return { installed: false };
  const destination = path.join("/Applications", appName);
  if (existsSync(destination)) return { installed: false, path: destination };

  try {
    cpSync(source, destination, { recursive: true, force: true });
    return { installed: true, path: destination };
  } catch (error) {
    return {
      installed: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function bundledOpenHandsImageArchive(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const root = resolveOfflineRuntimeDir(env);
  if (!root) return null;
  const archivePath = path.join(root, "docker-images", "openhands.tar");
  return existsSync(archivePath) ? archivePath : null;
}

export function installBundledOllamaModels(
  env: NodeJS.ProcessEnv = process.env,
): { installed: boolean; source?: string; destination?: string; error?: string } {
  const root = resolveOfflineRuntimeDir(env);
  if (!root) return { installed: false };
  const source = path.join(root, "ollama-models");
  if (!existsSync(source)) return { installed: false };
  const destination = env.OLLAMA_MODELS?.trim() || path.join(homedir(), ".ollama", "models");

  try {
    mkdirSync(destination, { recursive: true });
    cpSync(source, destination, { recursive: true, force: true });
    return { installed: true, source, destination };
  } catch (error) {
    return {
      installed: false,
      source,
      destination,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

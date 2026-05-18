import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const localConfigDir = path.join(rootDir, ".config", "label-configs");
const outputPath = path.join(
  rootDir,
  "src",
  "config",
  "private-label-configs.generated.ts"
);
const initialEnvKeys = new Set(Object.keys(process.env));

function parseEnvValue(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function loadEnvFile(filename) {
  const filePath = path.join(rootDir, filename);
  if (!fs.existsSync(filePath)) {
    return;
  }

  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    if (!key || initialEnvKeys.has(key)) {
      continue;
    }

    process.env[key] = parseEnvValue(trimmed.slice(separatorIndex + 1));
  }
}

function asConfigArray(value, source) {
  const configs = Array.isArray(value) ? value : [value];

  for (const config of configs) {
    if (!config || typeof config !== "object" || typeof config.id !== "string") {
      throw new Error(`${source} must contain a label config object with an id.`);
    }
  }

  return configs;
}

function readConfigFile(filePath) {
  return asConfigArray(
    JSON.parse(fs.readFileSync(filePath, "utf8")),
    path.relative(rootDir, filePath)
  );
}

function readLocalConfigs() {
  if (!fs.existsSync(localConfigDir)) {
    return [];
  }

  return fs
    .readdirSync(localConfigDir)
    .filter((filename) => filename.endsWith(".json"))
    .sort((a, b) => a.localeCompare(b))
    .flatMap((filename) => readConfigFile(path.join(localConfigDir, filename)));
}

function readEnvConfigs() {
  const raw =
    process.env.LABELAUDIO_PRIVATE_LABEL_CONFIG_B64 ??
    process.env.LABELAUDIO_PRIVATE_LABEL_CONFIGS_B64;

  if (!raw?.trim()) {
    return [];
  }

  const decoded = Buffer.from(raw.trim(), "base64").toString("utf8");
  return asConfigArray(JSON.parse(decoded), "private label config env");
}

function dedupeConfigs(configs) {
  const byId = new Map();

  for (const config of configs) {
    byId.set(config.id, config);
  }

  return [...byId.values()];
}

loadEnvFile(".env");
loadEnvFile(".env.local");

const privateConfigs = dedupeConfigs([...readLocalConfigs(), ...readEnvConfigs()]);
const source = `import type { LabelConfig } from "@/types/annotations";\n\nconst privateLabelConfigs: LabelConfig[] = ${JSON.stringify(privateConfigs, null, 2)};\n\nexport default privateLabelConfigs;\n`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, source);

console.log(
  `Prepared ${privateConfigs.length} private label config${privateConfigs.length === 1 ? "" : "s"}.`
);

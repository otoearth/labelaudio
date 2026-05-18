"use client";

import { validateLabelConfig } from "@/lib/taxonomy";
import type {
  AnnotationExport,
  AudioMetadata,
  LabelConfig
} from "@/types/annotations";
import type { RestorableAnnotationState } from "@/store/annotation-store";

const PROJECT_SCHEMA_VERSION = "labelaudio-project@2";
const ZIP_LOCAL_FILE_HEADER = 0x04034b50;
const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP_STORE_METHOD = 0;

export interface ProjectArchiveManifest {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  app: "labelaudio";
  savedAt: string;
  audioReference?: AudioMetadata | null;
  audioFile?: {
    path: string;
    filename: string;
    type: string;
    size: number;
  };
  annotation?: AnnotationExport;
  annotationPath?: "annotations.json";
  labelConfigId?: string;
  labelConfigPath?: "label-config.json";
  labelConfig?: LabelConfig;
  state: RestorableAnnotationState;
}

type ZipEntry = {
  name: string;
  data: Uint8Array;
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const CRC32_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC32_TABLE.length; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC32_TABLE[index] = value >>> 0;
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeArchiveName(filename: string) {
  return (
    filename
      .split(/[\\/]/)
      .pop()
      ?.replace(/[^\w.\-()[\] ]+/g, "_")
      .trim() || "audio"
  );
}

function createZipArchive(entries: ZipEntry[]) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = textEncoder.encode(entry.name);
    const data = entry.data;
    const checksum = crc32(data);
    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, ZIP_LOCAL_FILE_HEADER, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, ZIP_STORE_METHOD, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.byteLength, true);
    localView.setUint32(22, data.byteLength, true);
    localView.setUint16(26, name.byteLength, true);

    localParts.push(localHeader, name, data);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, ZIP_CENTRAL_DIRECTORY_HEADER, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, ZIP_STORE_METHOD, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.byteLength, true);
    centralView.setUint32(24, data.byteLength, true);
    centralView.setUint16(28, name.byteLength, true);
    centralView.setUint32(42, offset, true);
    centralParts.push(centralHeader, name);

    offset += localHeader.byteLength + name.byteLength + data.byteLength;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const endHeader = new Uint8Array(22);
  const endView = new DataView(endHeader.buffer);
  endView.setUint32(0, ZIP_END_OF_CENTRAL_DIRECTORY, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, centralOffset, true);

  const blobParts = [...localParts, ...centralParts, endHeader].map(
    (part) => part as unknown as BlobPart
  );

  return new Blob(blobParts, {
    type: "application/zip"
  });
}

function findEndOfCentralDirectory(data: Uint8Array) {
  const minOffset = Math.max(0, data.byteLength - 65_557);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  for (let offset = data.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }

  return -1;
}

function extractZipArchive(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const eocdOffset = findEndOfCentralDirectory(data);

  if (eocdOffset < 0) {
    throw new Error("Project file is not a valid archive.");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let centralOffset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map<string, Uint8Array>();

  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(centralOffset, true) !== ZIP_CENTRAL_DIRECTORY_HEADER) {
      throw new Error("Project archive is corrupted.");
    }

    const method = view.getUint16(centralOffset + 10, true);
    const compressedSize = view.getUint32(centralOffset + 20, true);
    const uncompressedSize = view.getUint32(centralOffset + 24, true);
    const nameLength = view.getUint16(centralOffset + 28, true);
    const extraLength = view.getUint16(centralOffset + 30, true);
    const commentLength = view.getUint16(centralOffset + 32, true);
    const localOffset = view.getUint32(centralOffset + 42, true);
    const nameStart = centralOffset + 46;
    const name = textDecoder.decode(data.subarray(nameStart, nameStart + nameLength));

    if (method !== ZIP_STORE_METHOD || compressedSize !== uncompressedSize) {
      throw new Error("Compressed project archives are not supported.");
    }

    if (view.getUint32(localOffset, true) !== ZIP_LOCAL_FILE_HEADER) {
      throw new Error("Project archive is corrupted.");
    }

    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    entries.set(name, data.slice(dataStart, dataStart + uncompressedSize));

    centralOffset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function parseProjectManifest(payload: unknown) {
  const manifest = payload as Partial<ProjectArchiveManifest>;
  if (
    manifest.schemaVersion !== PROJECT_SCHEMA_VERSION ||
    manifest.app !== "labelaudio" ||
    !manifest.state ||
    !manifest.state.metadata ||
    !Array.isArray(manifest.state.segments)
  ) {
    throw new Error("Project format is not supported.");
  }

  return manifest as ProjectArchiveManifest;
}

export function createProjectArchive(args: {
  state: RestorableAnnotationState;
  annotationExport: AnnotationExport;
  labelConfig: LabelConfig;
  audioBlob: Blob;
  audioFilename: string;
  onProgress?: (progress: number, message: string) => void;
}) {
  args.onProgress?.(0.62, "Preparing project manifest");
  const audioFilename = sanitizeArchiveName(args.audioFilename);
  const audioPath = `audio/${audioFilename}`;
  const archiveState: RestorableAnnotationState = {
    ...args.state,
    labelConfig: undefined,
    labelConfigId: args.labelConfig.id,
    labelConfigSource: undefined
  };
  const manifest: ProjectArchiveManifest = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    app: "labelaudio",
    savedAt: new Date().toISOString(),
    audioReference: args.state.metadata ? { ...args.state.metadata } : null,
    audioFile: {
      path: audioPath,
      filename: audioFilename,
      type: args.audioBlob.type || "application/octet-stream",
      size: args.audioBlob.size
    },
    annotation: args.annotationExport,
    annotationPath: "annotations.json",
    labelConfigId: args.labelConfig.id,
    labelConfigPath: "label-config.json",
    state: archiveState
  };

  return args.audioBlob.arrayBuffer().then((audioBuffer) => {
    args.onProgress?.(0.78, "Packing audio");
    const manifestBytes = textEncoder.encode(JSON.stringify(manifest, null, 2));
    const annotationBytes = textEncoder.encode(
      JSON.stringify(args.annotationExport, null, 2)
    );
    const labelConfigBytes = textEncoder.encode(
      JSON.stringify(args.labelConfig, null, 2)
    );
    args.onProgress?.(0.88, "Creating project archive");

    return createZipArchive([
      { name: "project.json", data: manifestBytes },
      { name: "annotations.json", data: annotationBytes },
      { name: "label-config.json", data: labelConfigBytes },
      { name: audioPath, data: new Uint8Array(audioBuffer) }
    ]);
  });
}

export async function readProjectArchive(file: File) {
  const data = new Uint8Array(await file.arrayBuffer());

  if (data.byteLength < 4) {
    throw new Error("Project file is empty.");
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== ZIP_LOCAL_FILE_HEADER) {
    const manifest = parseProjectManifest(JSON.parse(textDecoder.decode(data)));
    return {
      manifest,
      labelConfig: manifest.labelConfig
        ? validateLabelConfig(manifest.labelConfig)
        : undefined
    };
  }

  const entries = extractZipArchive(data);
  const manifestBytes = entries.get("project.json");

  if (!manifestBytes) {
    throw new Error("Project manifest was not found.");
  }

  const manifest = JSON.parse(
    textDecoder.decode(manifestBytes)
  ) as ProjectArchiveManifest;
  const annotationsBytes = entries.get("annotations.json");

  if (annotationsBytes && !manifest.annotation) {
    manifest.annotation = JSON.parse(textDecoder.decode(annotationsBytes));
  }

  const labelConfigBytes = entries.get(
    manifest.labelConfigPath ?? "label-config.json"
  );

  if (labelConfigBytes) {
    manifest.labelConfig = validateLabelConfig(
      JSON.parse(textDecoder.decode(labelConfigBytes))
    );
    manifest.labelConfigId = manifest.labelConfig.id;
  } else if (manifest.labelConfig) {
    manifest.labelConfig = validateLabelConfig(manifest.labelConfig);
    manifest.labelConfigId = manifest.labelConfig.id;
  }

  const parsedManifest = parseProjectManifest(manifest);
  const audioPath =
    parsedManifest.audioFile?.path ??
    [...entries.keys()].find((name) => name.startsWith("audio/"));
  const audioBytes = audioPath ? entries.get(audioPath) : undefined;
  const audioFilename =
    parsedManifest.audioFile?.filename ??
    audioPath?.split("/").pop() ??
    parsedManifest.state.metadata?.filename ??
    "project-audio";

  return {
    manifest: parsedManifest,
    labelConfig: parsedManifest.labelConfig,
    audioFile: audioBytes
      ? new File([audioBytes as unknown as BlobPart], audioFilename, {
          type: parsedManifest.audioFile?.type || "application/octet-stream"
        })
      : undefined
  };
}

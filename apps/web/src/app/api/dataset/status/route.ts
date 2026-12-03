import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const repositoryRoot = path.resolve(process.cwd(), "../..");
const dataRoot = path.join(repositoryRoot, "data");

async function existingSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function GET() {
  try {
    const config = JSON.parse(
      await readFile(
        path.join(repositoryRoot, "configs/datasets/ueikap-sar.json"),
        "utf8",
      ),
    ) as {
      dataset_name: string;
      record_url: string;
      doi: string;
      version: string;
      license: string;
      selected_archive: {
        filename: string;
        size_bytes: number;
        checksum: string;
      };
      selected_readme: string;
    };
    const archiveBytes = await existingSize(
      path.join(dataRoot, "raw", config.selected_archive.filename),
    );
    const readmeBytes = await existingSize(
      path.join(dataRoot, "raw", config.selected_readme),
    );
    const manifestPath = path.join(dataRoot, "manifests/zenodo-release.json");
    let verified = false;
    try {
      const release = JSON.parse(await readFile(manifestPath, "utf8")) as {
        files?: Record<string, { md5?: string; size_bytes?: number }>;
      };
      const archive = release.files?.[config.selected_archive.filename];
      verified =
        archive?.md5 === config.selected_archive.checksum.split(":")[1] &&
        archive?.size_bytes === config.selected_archive.size_bytes;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" &&
        !(error instanceof SyntaxError)
      )
        throw error;
    }
    let inventory: {
      file_count?: number;
      extension_counts?: Record<string, number>;
      relationship_counts?: Record<string, number>;
      annotation_schema_sample_count?: number;
      duplicate_group_count?: number;
      corrupt_json_count?: number;
      generated_at?: string;
    } | null = null;
    try {
      inventory = JSON.parse(
        await readFile(
          path.join(dataRoot, "manifests/ueikap-sar-summary.json"),
          "utf8",
        ),
      );
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" &&
        !(error instanceof SyntaxError)
      )
        throw error;
    }
    return Response.json(
      {
        dataset: {
          name: config.dataset_name,
          version: config.version,
          license: config.license,
          record_url: config.record_url,
          doi: config.doi,
        },
        archive: {
          filename: config.selected_archive.filename,
          expected_bytes: config.selected_archive.size_bytes,
          downloaded_bytes: archiveBytes,
          progress_fraction: Math.min(
            archiveBytes / config.selected_archive.size_bytes,
            1,
          ),
          complete: archiveBytes === config.selected_archive.size_bytes,
          checksum_expected: config.selected_archive.checksum,
          checksum_verified: verified,
        },
        readme: {
          filename: config.selected_readme,
          downloaded_bytes: readmeBytes,
        },
        extracted: await exists(path.join(dataRoot, "raw/UEIKAP_dataset_SAR")),
        inventory: inventory
          ? {
              available: true,
              file_count: inventory.file_count ?? null,
              extension_counts: inventory.extension_counts ?? {},
              relationship_counts: inventory.relationship_counts ?? {},
              annotation_schema_sample_count:
                inventory.annotation_schema_sample_count ?? 0,
              duplicate_group_count: inventory.duplicate_group_count ?? 0,
              corrupt_json_count: inventory.corrupt_json_count ?? 0,
              generated_at: inventory.generated_at ?? null,
            }
          : { available: false },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Unable to read dataset status", error);
    return Response.json(
      { error: "Dataset status is unavailable." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

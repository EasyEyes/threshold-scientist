/**
 * Dropping a source archive that holds an OpenDocument (.ods) study: the
 * study must be told from the archive's other spreadsheets by its content,
 * extracted byte for byte, and compile exactly as the same file dropped loose.
 *
 * @jest-environment node
 */
jest.mock("sweetalert2", () => ({
  __esModule: true,
  default: { fire: jest.fn(), showLoading: jest.fn(), close: jest.fn() },
}));
jest.mock("../../threshold/preprocess/auth/ensureValidToken", () => ({
  ensureValidToken: jest.fn().mockResolvedValue(true),
}));
jest.mock("../../threshold/preprocess/gitlabUtils", () => ({
  createOrUpdateCommonResources: jest.fn().mockResolvedValue(undefined),
  getCommonResourcesNames: jest.fn().mockResolvedValue([]),
}));
jest.mock("../../threshold/preprocess/user", () => ({
  redirectToOauth2: jest.fn(),
}));
jest.mock("../components/phraseFileApi", () => ({
  translatePhraseFileApi: jest.fn(),
}));

import JSZip from "jszip";
import * as XLSX from "xlsx";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { handleDrop, looksLikeExperimentTable } from "../components/dropzone";
import { userRepoFiles } from "../../threshold/preprocess/constants";
import { compileExperimentTableLocally } from "../../threshold/examples/localCompile";
import { localCompileTestOptions } from "../../threshold/tests/helpers/localCompile";
import { loadGlossaryForTests } from "../../threshold/tests/helpers/glossary";
import { loadPhrasesForTests } from "../../threshold/tests/helpers/phrases";

const STUDY = "myExperiment.ods";
const studyBytes = new Uint8Array(
  readFileSync(
    resolve(
      __dirname,
      "../../threshold/tests/fixtures/spreadsheets/minimal.ods",
    ),
  ),
);

/** A readable ODS workbook that is not a study: it has no block row. */
const translationsOds = () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["ⓛLanguageCode", "en", "fr"],
      ["Ⓛintro", "Hello", "Bonjour"],
    ]),
    "Sheet1",
  );
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "ods" }));
};

const archiveOf = async (archiveName, entries) => {
  const zip = new JSZip();
  for (const [name, content] of entries) zip.file(name, content);
  return new File(
    [await zip.generateAsync({ type: "uint8array" })],
    archiveName,
  );
};

const drop = async (file) => {
  const args = {
    addResourcesForApp: jest.fn(),
    handleExperimentFile: jest.fn(),
    handleArchiveBool: jest.fn(),
    handleArchiveZip: jest.fn(),
  };
  await handleDrop({ accessToken: "token" }, [file], ...Object.values(args));
  return args;
};

// Node has File but not the FileReader JSZip reads a dropped File with.
class NodeFileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(
      (result) => {
        this.result = result;
        this.onload({ target: this });
      },
      (error) => {
        this.error = error;
        this.onerror({ target: this });
      },
    );
  }
}

let tmpRoot;

const compile = async (subdirectory, bytes) => {
  const tablePath = join(tmpRoot, subdirectory, STUDY);
  mkdirSync(join(tmpRoot, subdirectory), { recursive: true });
  writeFileSync(tablePath, bytes);
  // The local compiler warns that the default font folder and the WASM font
  // module are unavailable here; neither affects the compiled conditions.
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    return await compileExperimentTableLocally(
      tablePath,
      localCompileTestOptions({ resourcesRoot: tmpRoot }),
    );
  } finally {
    warn.mockRestore();
  }
};

beforeAll(async () => {
  globalThis.FileReader ??= NodeFileReader;
  await loadGlossaryForTests();
  await loadPhrasesForTests();
});

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of Object.keys(userRepoFiles)) delete userRepoFiles[key];
  tmpRoot = mkdtempSync(join(tmpdir(), "ee-ods-archive-"));
});

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

it("reads the parameter column of an ODS study", async () => {
  expect(await looksLikeExperimentTable(new File([studyBytes], STUDY))).toBe(
    true,
  );
  expect(
    await looksLikeExperimentTable(
      new File([translationsOds()], "translations.ods"),
    ),
  ).toBe(false);
});

describe.each(["my.source.zip", "my.raw.source.zip"])(
  "an ODS study after another spreadsheet in %s",
  (archiveName) => {
    it("is selected, extracted unchanged, and compiles like the loose upload", async () => {
      const archive = await archiveOf(archiveName, [
        ["translations.ods", translationsOds()],
        [STUDY, studyBytes],
      ]);

      const { handleExperimentFile, handleArchiveBool } = await drop(archive);

      expect(handleArchiveBool).toHaveBeenCalledWith(true);
      expect(handleExperimentFile).toHaveBeenCalledTimes(1);
      const [experiment] = handleExperimentFile.mock.calls[0];
      expect(experiment.name).toBe(STUDY);
      expect(userRepoFiles.experiment).toBe(experiment);
      const extracted = new Uint8Array(await experiment.arrayBuffer());
      expect(Buffer.from(extracted).equals(Buffer.from(studyBytes))).toBe(true);

      const fromArchive = await compile("archive", extracted);
      const loose = await compile("loose", studyBytes);
      expect(fromArchive.blockingErrors).toEqual([]);
      expect(loose.blockingErrors).toEqual([]);
      expect(fromArchive.fileStringList.length).toBeGreaterThan(0);
      expect(fromArchive.fileStringList).toEqual(loose.fileStringList);
    });
  },
);

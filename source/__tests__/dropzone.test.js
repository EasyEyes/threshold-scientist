// Mocks must be declared before imports (jest hoists them)

jest.mock("sweetalert2", () => ({
  __esModule: true,
  default: {
    fire: jest.fn(),
    showLoading: jest.fn(),
    close: jest.fn(),
  },
}));

jest.mock("../../threshold/preprocess/auth/ensureValidToken", () => ({
  ensureValidToken: jest.fn().mockResolvedValue(true),
}));

jest.mock("../../threshold/preprocess/fileUtils", () => ({
  getFileExtension: jest.fn((f) => f.name.split(".").pop()),
  isAcceptableExtension: jest.fn().mockReturnValue(true),
  isValidateFileName: jest.fn().mockReturnValue(true),
}));

jest.mock("../../threshold/preprocess/utils", () => ({
  isExpTableFile: jest.fn().mockReturnValue(false),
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

// Controllable JSZip mock: tests set mockZipFiles to a { filename: contents }
// map; loadAsync yields a zip whose entries return those contents.
let mockZipFiles = {};
jest.mock(
  "jszip",
  () =>
    class {
      loadAsync() {
        const files = {};
        for (const name of Object.keys(mockZipFiles)) {
          files[name] = {
            async: async () => mockZipFiles[name],
          };
        }
        return Promise.resolve({ files });
      }
    },
);

const MOCK_USER = { accessToken: "token" };

function makeHandleDropArgs(overrides = {}) {
  return [
    MOCK_USER,
    [],
    jest.fn(), // addResourcesForApp
    jest.fn(), // handleExperimentFile
    jest.fn(), // handleArchiveBool
    jest.fn(), // handleArchiveZip
    ...Object.values(overrides),
  ];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockZipFiles = {};
  require("../../threshold/preprocess/utils").isExpTableFile.mockReturnValue(
    false,
  );

  // Swal.fire must invoke didOpen so the async body runs in tests
  const Swal = require("sweetalert2").default;
  Swal.fire.mockImplementation(async (opts) => {
    if (opts.didOpen) await opts.didOpen();
  });

  // Reset mutable state on the real userRepoFiles object
  const { userRepoFiles } = require("../../threshold/preprocess/constants");
  userRepoFiles.phrases = [];
  userRepoFiles.requestedPhrases = [];
  userRepoFiles.impulseResponses = [];
  userRepoFiles.frequencyResponses = [];
  userRepoFiles.targetSoundLists = [];
  userRepoFiles.experiment = null;
});

// ── Cycle 1: translatePhraseFileApi is called for a phrase file ───────────────

describe("handleDrop — phrase file detected", () => {
  it("uploads a pretranslated Numbers phrase file and compiles the selected study", async () => {
    const XLSX = require("xlsx");
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { isExpTableFile } = require("../../threshold/preprocess/utils");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");
    const {
      createOrUpdateCommonResources,
    } = require("../../threshold/preprocess/gitlabUtils");
    const { parsePhraseFile } = require("../components/parsePhraseFile");
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["~LanguageCode", "en", "fr"],
        ["Ⓛgreeting", "Hello", "Bonjour"],
      ]),
      "Phrases",
    );
    const bytes = XLSX.write(book, {
      type: "array",
      bookType: "numbers",
      numbers: require("xlsx/dist/xlsx.zahl"),
    });
    const phrases = new File([bytes], "Study.phrases.numbers");
    phrases.arrayBuffer = async () => bytes;
    const study = new File(
      ["_languagePhrasesSpreadsheet,Study.phrases.numbers"],
      "study.csv",
    );
    isExpTableFile.mockReturnValue(true);
    const onExperiment = jest.fn();

    await handleDrop(
      MOCK_USER,
      [phrases, study],
      jest.fn(),
      onExperiment,
      jest.fn(),
      jest.fn(),
    );

    expect(translatePhraseFileApi).not.toHaveBeenCalled();
    expect(createOrUpdateCommonResources).toHaveBeenCalledWith(MOCK_USER, [
      phrases,
    ]);
    expect(userRepoFiles.phrases).toEqual([phrases]);
    expect(onExperiment).toHaveBeenCalledWith(study);
    const { phraseTable } = await parsePhraseFile(phrases);
    expect(phraseTable.get("ⓛgreeting").get("fr")).toBe("Bonjour");
  });

  it("uploads a named *.phrases.xlsx without translating it", async () => {
    const XLSX = require("xlsx");
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");
    const {
      createOrUpdateCommonResources,
    } = require("../../threshold/preprocess/gitlabUtils");
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["", "A'"],
        ["ⓃfontFile1", "Omfug.woff"],
      ]),
      "Phrases",
    );
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
    const namedFile = new File([bytes], "Acuity24Fonts.phrases.xlsx");
    namedFile.arrayBuffer = async () => bytes;
    const refreshedListings = {
      phrases: { kind: "ready", names: [namedFile.name] },
    };
    const {
      getCommonResourcesNames,
    } = require("../../threshold/preprocess/gitlabUtils");
    getCommonResourcesNames.mockResolvedValue(refreshedListings);
    const addResourcesForApp = jest.fn();

    await handleDrop(
      MOCK_USER,
      [namedFile],
      addResourcesForApp,
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(translatePhraseFileApi).not.toHaveBeenCalled();
    expect(createOrUpdateCommonResources).toHaveBeenCalledWith(MOCK_USER, [
      namedFile,
    ]);
    expect(userRepoFiles.phrases).toEqual([namedFile]);
    expect(getCommonResourcesNames).toHaveBeenCalledWith(MOCK_USER);
    expect(addResourcesForApp).toHaveBeenCalledWith(refreshedListings);
    expect(
      createOrUpdateCommonResources.mock.invocationCallOrder[0],
    ).toBeLessThan(addResourcesForApp.mock.invocationCallOrder[0]);
  });

  it("skips language translation when the study only requests named phrases", async () => {
    const XLSX = require("xlsx");
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { isExpTableFile } = require("../../threshold/preprocess/utils");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");
    const makeFile = (name, rows) => {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet(rows),
        "Sheet1",
      );
      const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
      const file = new File([bytes], name);
      file.arrayBuffer = async () => bytes;
      return file;
    };
    const study = makeFile("Acuity24Fonts.xlsx", [
      ["_phrasesColumnName", "A'"],
      ["_phrasesSpreadsheet", "Acuity24Fonts.phrases.xlsx"],
      ["font", "ⓃfontFile1"],
    ]);
    const named = makeFile("Acuity24Fonts.phrases.xlsx", [
      ["", "A'"],
      ["ⓃfontFile1", "Omfug.woff"],
    ]);
    const unrelatedLanguage = makeFile("Other.phrases.xlsx", [
      ["ⓁLanguageCode", "en"],
      ["ⓁTitle", "Title"],
    ]);
    isExpTableFile.mockImplementation((file) => file.name === study.name);

    await handleDrop(
      MOCK_USER,
      [study, named, unrelatedLanguage],
      jest.fn(),
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(translatePhraseFileApi).not.toHaveBeenCalled();
    expect(userRepoFiles.phrases).toEqual([named]);
    expect(userRepoFiles.experiment).toBe(study);
  });

  it("calls translatePhraseFileApi for a *.phrases.xlsx file", async () => {
    const { handleDrop } = require("../components/dropzone");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");

    const translatedFile = new File(["translated"], "MyStudy.phrases.xlsx");
    translatePhraseFileApi.mockResolvedValue(translatedFile);

    const phraseFile = new File(["original"], "MyStudy.phrases.xlsx");
    const refreshedListings = {
      phrases: { kind: "ready", names: [translatedFile.name] },
    };
    const {
      getCommonResourcesNames,
    } = require("../../threshold/preprocess/gitlabUtils");
    getCommonResourcesNames.mockResolvedValue(refreshedListings);
    const addResourcesForApp = jest.fn();

    await handleDrop(
      MOCK_USER,
      [phraseFile],
      addResourcesForApp,
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(translatePhraseFileApi).toHaveBeenCalledWith(phraseFile);
    expect(getCommonResourcesNames).toHaveBeenCalledWith(MOCK_USER);
    expect(addResourcesForApp).toHaveBeenCalledWith(refreshedListings);
  });

  // ── Cycle 2: translated file stored, not the original ─────────────────────

  it("stores the translated file in userRepoFiles.phrases, not the original", async () => {
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");

    const translatedFile = new File(["t"], "DenisLanguage.phrases.xlsx");
    translatePhraseFileApi.mockResolvedValue(translatedFile);

    const originalFile = new File(["orig"], "DenisLanguage.phrases.xlsx");

    await handleDrop(
      MOCK_USER,
      [originalFile],
      jest.fn(),
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(userRepoFiles.phrases).toHaveLength(1);
    expect(userRepoFiles.phrases[0]).toBe(translatedFile);
    expect(userRepoFiles.phrases[0]).not.toBe(originalFile);
  });
});

// ── isPhraseFile predicate: detection by *.phrases.xlsx filename ──────────────

describe("isPhraseFile — filename detection", () => {
  it("recognises a *.phrases.xlsx file by its name", () => {
    const { isPhraseFile } = require("../components/dropzone");
    expect(isPhraseFile(new File([], "DenisLanguage.phrases.xlsx"))).toBe(true);
  });
});

// ── Archive wiring: bundled phrase file reaches the store, verbatim ───────────

describe("handleDrop — phrase file inside an export archive", () => {
  it("stores the bundled *.phrases.xlsx in userRepoFiles, without translating it", async () => {
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { isExpTableFile } = require("../../threshold/preprocess/utils");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");

    // The archive holds an experiment table and a phrase library.
    isExpTableFile.mockImplementation((f) => f.name === "study.xlsx");
    mockZipFiles = {
      "study.xlsx": "exp",
      "DenisLanguage.phrases.xlsx": "phrases",
    };

    const archive = new File(["zip"], "study.export.zip");

    await handleDrop(
      MOCK_USER,
      [archive],
      jest.fn(),
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(userRepoFiles.phrases).toHaveLength(1);
    expect(userRepoFiles.phrases[0].name).toBe("DenisLanguage.phrases.xlsx");
    expect(translatePhraseFileApi).not.toHaveBeenCalled();
  });
});

// ── Uncompiled archives: *.raw.source.zip (and older *.lax.export.zip) ──────

describe("handleDrop — uncompiled source archive (from Select file to download raw source)", () => {
  it.each(["myStudy.raw.source.zip", "myStudy.lax.export.zip"])(
    "treats %s as a compilable source archive",
    async (fileName) => {
      const { handleDrop } = require("../components/dropzone");
      const { userRepoFiles } = require("../../threshold/preprocess/constants");
      const { isExpTableFile } = require("../../threshold/preprocess/utils");

      isExpTableFile.mockImplementation((f) => f.name === "myStudy.csv");
      mockZipFiles = {
        "myStudy.csv": "exp",
        "Sloan.woff2": "font",
      };

      const archive = new File(["zip"], fileName);
      const handleExperimentFile = jest.fn();
      const handleArchiveBool = jest.fn();
      const handleArchiveZip = jest.fn();

      await handleDrop(
        MOCK_USER,
        [archive],
        jest.fn(),
        handleExperimentFile,
        handleArchiveBool,
        handleArchiveZip,
      );

      expect(handleArchiveBool).toHaveBeenCalledWith(true);
      expect(handleArchiveZip).toHaveBeenCalledWith(archive);
      expect(userRepoFiles.experiment.name).toBe("myStudy.csv");
      expect(handleExperimentFile).toHaveBeenCalledWith(
        userRepoFiles.experiment,
      );
    },
  );
});

// ── Archive nesting: manually re-zipped exports wrap files in a folder ────────

describe("handleDrop — export archive re-zipped inside a wrapping folder", () => {
  it("flattens entry paths so bundled files keep their bare names", async () => {
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const { isExpTableFile } = require("../../threshold/preprocess/utils");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");

    isExpTableFile.mockImplementation((f) => f.name === "study.xlsx");
    // Layout produced by unzipping an export, editing, and re-zipping the
    // enclosing folder (plus typical OS junk entries).
    mockZipFiles = {
      "study.export/": "",
      "study.export/study.xlsx": "exp",
      "study.export/DenisLanguage.phrases.xlsx": "phrases",
      "__MACOSX/study.export/._DenisLanguage.phrases.xlsx": "junk",
      "study.export/.DS_Store": "junk",
    };

    const archive = new File(["zip"], "study.export.zip");
    const handleExperimentFile = jest.fn();

    await handleDrop(
      MOCK_USER,
      [archive],
      jest.fn(),
      handleExperimentFile,
      jest.fn(),
      jest.fn(),
    );

    expect(userRepoFiles.experiment.name).toBe("study.xlsx");
    expect(handleExperimentFile).toHaveBeenCalledWith(userRepoFiles.experiment);
    // The phrase file keeps its bare name, and the __MACOSX copy is ignored
    expect(userRepoFiles.phrases).toHaveLength(1);
    expect(userRepoFiles.phrases[0].name).toBe("DenisLanguage.phrases.xlsx");
    expect(translatePhraseFileApi).not.toHaveBeenCalled();
  });
});

// ── Cycle 3: non-phrase xlsx falls through to generic resources ───────────────

describe("handleDrop — non-phrase xlsx unaffected", () => {
  it("routes an xlsx with no requestedPhrases match to createOrUpdateCommonResources", async () => {
    const { handleDrop } = require("../components/dropzone");
    const { userRepoFiles } = require("../../threshold/preprocess/constants");
    const {
      createOrUpdateCommonResources,
    } = require("../../threshold/preprocess/gitlabUtils");
    const { translatePhraseFileApi } = require("../components/phraseFileApi");

    // requestedPhrases is empty — no phrase file expected
    const genericXlsx = new File(["data"], "SomeData.xlsx");

    await handleDrop(
      MOCK_USER,
      [genericXlsx],
      jest.fn(),
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );

    expect(translatePhraseFileApi).not.toHaveBeenCalled();
    expect(userRepoFiles.phrases).toHaveLength(0);
    expect(createOrUpdateCommonResources).toHaveBeenCalledWith(
      MOCK_USER,
      expect.arrayContaining([genericXlsx]),
    );
  });
});

describe("handleDrop — overlapping phrase submissions", () => {
  it("does not let an older listing hide a successfully uploaded phrase", async () => {
    const XLSX = require("xlsx");
    const { handleDrop } = require("../components/dropzone");
    const {
      createOrUpdateCommonResources,
      getCommonResourcesNames,
    } = require("../../threshold/preprocess/gitlabUtils");
    const makeFile = (name) => {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet([
          ["", "Paid"],
          ["ⓃConsentForm", "Consent.pdf"],
        ]),
        "Sheet1",
      );
      const bytes = XLSX.write(workbook, {
        type: "array",
        bookType: "xlsx",
      });
      const file = new File([bytes], name);
      file.arrayBuffer = async () => bytes;
      return file;
    };
    const first = makeFile("First.phrases.xlsx");
    const second = makeFile("Second.phrases.xlsx");
    let finishFirstUpload;
    const firstUpload = new Promise((resolve) => {
      finishFirstUpload = resolve;
    });
    createOrUpdateCommonResources.mockImplementation((_user, files) =>
      files[0] === first ? firstUpload : Promise.resolve(),
    );
    const refreshes = [];
    getCommonResourcesNames.mockImplementation(
      () => new Promise((resolve) => refreshes.push(resolve)),
    );
    const addResourcesForApp = jest.fn();
    const flushUntil = async (predicate) => {
      for (let i = 0; i < 100 && !predicate(); i++) {
        await Promise.resolve();
      }
      expect(predicate()).toBe(true);
    };
    const listings = (names) => ({ phrases: { kind: "ready", names } });
    const both = listings([first.name, second.name]);
    const stale = listings([second.name]);

    const firstDrop = handleDrop(
      MOCK_USER,
      [first],
      addResourcesForApp,
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );
    const secondDrop = handleDrop(
      MOCK_USER,
      [second],
      addResourcesForApp,
      jest.fn(),
      jest.fn(),
      jest.fn(),
    );
    await flushUntil(() => refreshes.length === 1);
    finishFirstUpload();
    await flushUntil(() => refreshes.length === 2);

    refreshes[1](both);
    await firstDrop;
    refreshes[0](stale);
    await secondDrop;

    expect(addResourcesForApp).toHaveBeenLastCalledWith(both);
  });
});

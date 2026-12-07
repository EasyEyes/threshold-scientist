import { parsePhraseFile } from "../components/parsePhraseFile";
import * as XLSX from "../../threshold/node_modules/xlsx";

jest.mock("../../threshold/node_modules/xlsx", () => ({
  read: jest.fn(),
  utils: { sheet_to_json: jest.fn() },
}));

const DUMMY_BUFFER = new ArrayBuffer(8);
const DUMMY_WORKBOOK = { SheetNames: ["Sheet1"], Sheets: { Sheet1: {} } };
const makePhraseFile = () => ({
  name: "phrases.xlsx",
  arrayBuffer: jest.fn().mockResolvedValue(DUMMY_BUFFER),
});

beforeEach(() => {
  jest.clearAllMocks();
  XLSX.read.mockReturnValue(DUMMY_WORKBOOK);
});

// ── Cycle 1: valid xlsx ───────────────────────────────────────────────────────

describe("parsePhraseFile — valid xlsx", () => {
  it("returns phraseTable, sourceLanguageCode, and availableLanguageCodes", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["~LanguageCode", "en", "ar"],
      ["~LettersAndReading", "Letters and Reading", "الحروف والقراءة"],
      ["~WelcomeMessage", "Welcome", "مرحبا"],
    ]);

    const file = makePhraseFile();
    const result = await parsePhraseFile(file);

    expect(result.sourceLanguageCode).toBe("en");
    expect(result.availableLanguageCodes).toEqual(["en", "ar"]);

    expect(result.phraseTable.get("~lettersandreading")).toEqual(
      new Map([
        ["en", "Letters and Reading"],
        ["ar", "الحروف والقراءة"],
      ]),
    );
    expect(result.phraseTable.get("~welcomemessage")).toEqual(
      new Map([
        ["en", "Welcome"],
        ["ar", "مرحبا"],
      ]),
    );
    expect(result.phraseTable.get("~languagecode")).toEqual(
      new Map([
        ["en", "en"],
        ["ar", "ar"],
      ]),
    );
  });

  it("normalises symbolic name keys to lowercase regardless of input casing", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["~LanguageCode", "fr"],
      ["~MixedCaseKey", "Bonjour"],
    ]);

    const file = makePhraseFile();
    const result = await parsePhraseFile(file);

    expect(result.phraseTable.has("~mixedcasekey")).toBe(true);
    expect(result.phraseTable.has("~MixedCaseKey")).toBe(false);
    expect(result.phraseTable.has("mixedcasekey")).toBe(false);
  });
});

// ── Cycle 2: missing ~LanguageCode row ────────────────────────────────────────

describe("parsePhraseFile — missing ~LanguageCode row", () => {
  it("rejects with a descriptive error naming the missing row", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["~WelcomeMessage", "Hello", "Hola"],
    ]);

    const file = makePhraseFile();
    await expect(parsePhraseFile(file)).rejects.toThrow("~LanguageCode");
  });

  it("does not accept an unprefixed LanguageCode row", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["LanguageCode", "en"],
      ["~WelcomeMessage", "Hello"],
    ]);

    await expect(parsePhraseFile(makePhraseFile())).rejects.toThrow(
      "~LanguageCode",
    );
  });
});

// ── Cycle 3: single-column xlsx ───────────────────────────────────────────────

describe("parsePhraseFile — single-column xlsx", () => {
  it("rejects with a descriptive error when no language columns exist", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([["~LanguageCode"], ["~Hello"]]);

    const file = makePhraseFile();
    await expect(parsePhraseFile(file)).rejects.toThrow(/no language columns/i);
  });
});

describe("new phrase formats", () => {
  it("parses Ⓛ language rows", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["ⓁLanguageCode", "en", "fr"],
      ["ⓁGreeting", "Hello", "Bonjour"],
    ]);
    const result = await parsePhraseFile(makePhraseFile());
    expect(result.phraseTable.get("ⓛgreeting")?.get("fr")).toBe("Bonjour");
  });

  it("parses Ⓝ names using first-row column names and permits Ⓛ references", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["", "A", "B"],
      ["ⓃGreeting", "Hello", "ⓁGreeting"],
    ]);
    const result = await parsePhraseFile(makePhraseFile(), "name");
    expect(result.phraseTable.get("ⓝgreeting")?.get("B")).toBe("ⓁGreeting");
  });

  it("rejects recursive Ⓝ references", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["", "A"],
      ["ⓃGreeting", "ⓃGreeting"],
    ]);
    await expect(parsePhraseFile(makePhraseFile(), "name")).rejects.toThrow(
      /disallowed/,
    );
  });

  it("rejects symbolic references in Ⓛ phrases", async () => {
    XLSX.utils.sheet_to_json.mockReturnValue([
      ["ⓁLanguageCode", "en"],
      ["ⓁGreeting", "ⓃGreeting"],
    ]);
    await expect(parsePhraseFile(makePhraseFile())).rejects.toThrow(
      /disallowed/,
    );
  });
});

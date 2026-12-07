// Heavy browser-only modules must be mocked before gitlabUtils is imported.
jest.mock("sweetalert2", () => ({
  __esModule: true,
  default: {
    fire: jest.fn(),
    close: jest.fn(),
    isVisible: jest.fn(() => false),
    getPopup: jest.fn(),
  },
}));
jest.mock("file-saver", () => ({ saveAs: jest.fn() }));
jest.mock("jszip");
jest.mock("../../threshold/components/sentry", () => ({
  captureError: jest.fn(),
  captureMessage: jest.fn(),
  captureCompilerFailure: jest.fn(),
  recordCompilerPhase: jest.fn(),
  getHttpErrorDetails: jest.fn((error) => ({
    responseStatus: error?.status,
    responseStatusText: error?.statusText,
    endpoint: error?.endpoint,
    method: error?.method,
  })),
}));
jest.mock("../../threshold/components/compatibilityCheck", () => ({
  convertLanguageToLanguageCode: jest.fn(),
  getCompatibilityRequirements: jest.fn(() => ({
    compatibilityRequirements: [""],
  })),
}));
jest.mock("../../threshold/parameters/glossaryRegistry", () => ({
  getGlossary: jest.fn(() => ({})),
}));
jest.mock("../../threshold/preprocess/files", () => ({
  _loadDir: [],
  _loadFiles: [],
}));
jest.mock("../../threshold/preprocess/global", () => ({
  compatibilityRequirements: { previousParsedInfo: null, previousL: null },
  typekit: { kitId: "" },
}));
jest.mock("../../threshold/preprocess/getDuration", () => ({
  durations: {},
  padToSameLength: jest.fn(),
}));
jest.mock("../../threshold/preprocess/fileUtils", () => ({
  assetUsesBase64: jest.fn(),
  encodeGitlabFilePath: jest.fn((p) => p),
  getAssetFileContent: jest.fn(),
  getAssetFileContentBase64: jest.fn(),
  getBase64Data: jest.fn(),
  getBase64FileDataFromGitLab: jest.fn(),
  getFileExtension: jest.fn((f) => f.name?.split(".").pop() ?? ""),
  getFileTextData: jest.fn(),
  getTextFileDataFromGitLab: jest.fn(),
  readXLSXFile: jest.fn(),
}));
jest.mock("../../threshold/preprocess/utils", () => ({
  getDateAndTimeString: jest.fn(() => "2024-01-01"),
  isExpTableFile: jest.fn(),
}));
jest.mock("../../threshold/preprocess/retry", () => ({
  wait: jest.fn().mockResolvedValue(undefined),
  getRetryDelayMs: jest.fn(() => 0),
}));
jest.mock("../../threshold/preprocess/fetchAllPages", () => ({
  fetchAllPages: jest.fn(),
}));
jest.mock("../../threshold/preprocess/constants", () => ({
  acceptableExtensions: {},
  acceptableResourcesExtensionsOfTextDataType: [],
  resourcesFileTypes: [],
  resourcesRepoName: "EasyEyesResources",
  ThresholdRepoFiles: class {},
  userRepoFiles: {
    requestedFonts: [],
    requestedForms: [],
    requestedTexts: [],
    requestedFolders: [],
    requestedImages: [],
    requestedCode: [],
    blockFiles: [],
  },
}));
jest.mock("../../threshold/preprocess/auth/config", () => ({
  getAuthConfig: () => ({ clientId: "test", redirectUri: "http://test" }),
}));
jest.mock("../../threshold/preprocess/auth/gitlabOAuthClient", () => ({
  GitLabOAuthClient: { loadFromStorage: jest.fn() },
}));
jest.mock("../../threshold/preprocess/gitlabSearch");
jest.mock("../../threshold/preprocess/xlsxExport", () => ({
  extractWorkbookFormatting: jest.fn(),
  rebuildStyledWorkbook: jest.fn(),
}));
import { GitLabOAuthClient } from "../../threshold/preprocess/auth/gitlabOAuthClient";
import Swal from "sweetalert2";
import * as gitlabSearch from "../../threshold/preprocess/gitlabSearch";
import {
  generateAndUploadCompletionURL,
  createProlificStudyIdFile,
  getProlificStudyId,
  getProlificStudyConfig,
  getRecruitmentServiceConfig,
} from "../components/prolificPersistence";
import {
  getProlificToken,
  createOrUpdateProlificToken,
} from "../components/prolificToken";
const mockLoadFromStorage = GitLabOAuthClient.loadFromStorage;
const mockSearch = gitlabSearch.searchProjectByName;
const mockSearchMany = gitlabSearch.searchProjectsByName;
function makeApiClient(responseData, status = 201) {
  return {
    apiRequest: jest.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: jest.fn().mockResolvedValue(responseData),
      headers: { get: jest.fn().mockReturnValue(null) },
      text: jest.fn().mockResolvedValue(""),
      body: null,
    }),
    getAccessToken: jest.fn().mockReturnValue("tok"),
    ensureValidToken: jest.fn().mockResolvedValue(undefined),
  };
}
function makeUser(overrides = {}) {
  return {
    id: "123",
    accessToken: "",
    projectList: Promise.resolve([]),
    initProjectList: jest.fn().mockResolvedValue(undefined),
    currentExperiment: { _pavloviaNewExperimentBool: false },
    totalProjectPages: 1,
    ...overrides,
  };
}
beforeEach(() => jest.clearAllMocks());
describe("getProlificStudyConfig", () => {
  it("loads the selected repository's persisted Prolific settings", async () => {
    const config = {
      titleOfStudy: "Selected study",
      experimentUrl: "https://run.pavlovia.org/scientist/selected-study",
    };
    const client = makeApiClient({});
    client.apiRequest.mockResolvedValue({
      ok: true,
      text: jest.fn().mockResolvedValue(JSON.stringify(config)),
    });
    mockLoadFromStorage.mockReturnValue(client);
    await expect(
      getProlificStudyConfig(makeUser(), "study-42"),
    ).resolves.toEqual(config);
    expect(client.apiRequest).toHaveBeenCalledWith(
      "/projects/study-42/repository/files/.easyeyes/prolific-study-config.json/raw?ref=master",
      { expectedStatuses: [404] },
    );
  });
});
describe("generateAndUploadCompletionURL", () => {
  it("stops creation and preserves Pavlovia's error when the completion-code upload fails", async () => {
    const client = makeApiClient({});
    client.apiRequest
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockRejectedValueOnce(new Error("403 Forbidden"));
    mockLoadFromStorage.mockReturnValue(client);
    await expect(generateAndUploadCompletionURL({ id: 42 })).rejects.toThrow(
      "Pavlovia could not save the Prolific completion codes. 403 Forbidden",
    );
    expect(Swal.fire).not.toHaveBeenCalled();
  });
  it.each([
    [true, "update"],
    [false, "create"],
  ])(
    "when configExists=%s, uses the GitLab %s action",
    async (configExists, expectedAction) => {
      const client = makeApiClient({});
      client.apiRequest
        .mockResolvedValueOnce({ ok: configExists })
        .mockResolvedValueOnce({ json: jest.fn().mockResolvedValue({}) });
      mockLoadFromStorage.mockReturnValue(client);
      const user = makeUser({
        currentExperiment: { prolificWorkspaceModeBool: true },
      });
      await generateAndUploadCompletionURL({ id: 42 });
      const commitRequest = client.apiRequest.mock.calls[1][1];
      const commitBody = JSON.parse(commitRequest.body);
      expect(commitBody.actions[0].action).toBe(expectedAction);
    },
  );
});
describe("Prolific study ID persistence errors", () => {
  it("allows a missing ID file before creating a study", async () => {
    const client = makeApiClient({}, 404);
    mockLoadFromStorage.mockReturnValue(client);
    await expect(getProlificStudyId(makeUser(), 42)).resolves.toBe("");
    expect(client.apiRequest).toHaveBeenCalledWith(
      expect.stringContaining("ProlificStudyId.txt"),
      { expectedStatuses: [404] },
    );
  });
  it("propagates lookup failures instead of treating them as a missing study", async () => {
    const client = makeApiClient({});
    client.apiRequest.mockRejectedValue(new Error("401 Unauthorized"));
    mockLoadFromStorage.mockReturnValue(client);
    await expect(getProlificStudyId(makeUser(), 42)).rejects.toThrow(
      "Pavlovia could not read ProlificStudyId.txt. 401 Unauthorized",
    );
  });
  it("propagates save failures to the creation dialog without showing a second icon-bearing dialog", async () => {
    const client = makeApiClient({});
    client.apiRequest.mockRejectedValue(new Error("403 Forbidden"));
    mockLoadFromStorage.mockReturnValue(client);
    await expect(
      createProlificStudyIdFile({ id: 42 }, makeUser(), "study-id"),
    ).rejects.toThrow(
      "Pavlovia could not save ProlificStudyId.txt. 403 Forbidden",
    );
    expect(Swal.fire).not.toHaveBeenCalled();
  });
});
// ─── Cycle 4: getProlificToken finds repo via search ─────────────────────────
describe("getProlificToken — finds EasyEyesResources via search", () => {
  it("returns empty string when searchProjectByName returns null", async () => {
    mockSearch.mockResolvedValue(null);
    const result = await getProlificToken(makeUser());
    expect(result).toBe("");
    expect(mockSearch).toHaveBeenCalledWith(
      expect.anything(),
      "EasyEyesResources",
    );
  });
});
// ─── Cycle 5: createOrUpdateProlificToken finds repo via search ──────────────
describe("createOrUpdateProlificToken — finds EasyEyesResources via search", () => {
  it("calls searchProjectByName to locate the resources repo", async () => {
    const repo = { id: "99", name: "EasyEyesResources" };
    mockSearch.mockResolvedValue(repo);
    const client = makeApiClient({});
    mockLoadFromStorage.mockReturnValue(client);
    const user = makeUser();
    await createOrUpdateProlificToken(user, "tok123");
    expect(mockSearch).toHaveBeenCalledWith(user, "EasyEyesResources");
  });
});
// ─── Cycle 19: createOrUpdateProlificToken — null guard ──────────────────────
describe("createOrUpdateProlificToken — null guard when EasyEyesResources is missing", () => {
  afterEach(() => mockSearch.mockReset());
  it("does not throw and calls createEmptyRepo when searchProjectByName returns null", async () => {
    const createdRepo = { id: "55", name: "EasyEyesResources" };
    // First call: createOrUpdateProlificToken's own search → null (repo missing)
    // Second call: createResourcesRepo pre-flight → null (still missing, so POST fires)
    mockSearch.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const client = makeApiClient(createdRepo, 201);
    mockLoadFromStorage.mockReturnValue(client);
    const user = makeUser();
    await expect(
      createOrUpdateProlificToken(user, "tok-abc"),
    ).resolves.not.toThrow();
    const postCalls = client.apiRequest.mock.calls
      .filter((c) => c[1]?.method === "POST")
      .map((c) => c[0]);
    expect(postCalls.some((url) => url === "/projects")).toBe(true);
  });
  it("writes the token using the id from the newly created repo", async () => {
    const createdRepo = { id: "55", name: "EasyEyesResources" };
    mockSearch.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const client = makeApiClient(createdRepo, 201);
    mockLoadFromStorage.mockReturnValue(client);
    const user = makeUser();
    await createOrUpdateProlificToken(user, "tok-abc");
    // pushCommits posts to /projects/:id/repository/commits — check the id used
    const commitCalls = client.apiRequest.mock.calls
      .filter((c) => c[0].includes("/repository/commits"))
      .map((c) => c[0]);
    expect(commitCalls.some((url) => url.includes("/55/"))).toBe(true);
  });
  it("does not call createEmptyRepo when EasyEyesResources already exists", async () => {
    const existingRepo = { id: "99", name: "EasyEyesResources" };
    mockSearch.mockResolvedValue(existingRepo);
    const client = makeApiClient({});
    mockLoadFromStorage.mockReturnValue(client);
    await createOrUpdateProlificToken(makeUser(), "tok-xyz");
    const postCalls = client.apiRequest.mock.calls
      .filter((c) => c[1]?.method === "POST")
      .map((c) => c[0]);
    expect(postCalls.some((url) => url === "/projects")).toBe(false);
  });
});

test("U09 reads the recruitment configuration by selected repository ID", async () => {
  const content = btoa("name,Prolific\ncode,490\nprolificWorkspace,true");
  const client = makeApiClient({ content }, 200);
  mockLoadFromStorage.mockReturnValue(client);
  await expect(getRecruitmentServiceConfig("study-42")).resolves.toMatchObject({
    recruitmentServiceName: "Prolific",
    recruitmentServiceCompletionCode: "490",
  });
  expect(client.apiRequest).toHaveBeenCalledWith(
    "/projects/study-42/repository/files/recruitmentServiceConfig%2Ecsv?ref=master",
    { expectedStatuses: [404] },
  );
});

test("U14 the participant reader accepts all three codes produced by the Compiler writer", async () => {
  const client = makeApiClient({}, 200);
  mockLoadFromStorage.mockReturnValue(client);
  const codes = await generateAndUploadCompletionURL({ id: 42 });
  const commit = JSON.parse(client.apiRequest.mock.calls[1][1].body);
  const csv = commit.actions[0].content;
  const Papa = require("../../threshold/node_modules/papaparse");
  const parse = Papa.parse;
  const parser = jest
    .spyOn(Papa, "parse")
    .mockImplementation((_path, options) => {
      options.complete(parse(csv));
    });
  try {
    const {
      loadRecruitmentServiceConfig,
      recruitmentServiceData,
    } = require("../../threshold/components/recruitmentService");
    await loadRecruitmentServiceConfig();
    expect(recruitmentServiceData).toMatchObject({
      name: "Prolific",
      code: codes.code,
      incompatibleCode: codes.incompatibleCompletionCode,
      abortedCode: codes.abortedCompletionCode,
      url: expect.stringContaining(codes.code),
    });
  } finally {
    parser.mockRestore();
  }
});

test("U09 rejects an existing blank saved ID file", async () => {
  const client = makeApiClient({}, 200);
  mockLoadFromStorage.mockReturnValue(client);
  await expect(getProlificStudyId(makeUser(), 42)).rejects.toThrow(
    "Pavlovia returned an invalid ProlificStudyId.txt file.",
  );
});

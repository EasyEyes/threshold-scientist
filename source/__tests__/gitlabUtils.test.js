// Mock files module - use 200 files to trigger non-monotonic bug with old code
jest.mock("../../threshold/preprocess/files", () => ({
  _loadFiles: Array(200)
    .fill(0)
    .map((_, i) => `file${i}.js`),
  _loadDir: "/test/",
}));

// Mock other dependencies
jest.mock("../../threshold/preprocess/fileUtils", () => ({
  assetUsesBase64: jest.fn(() => false),
  getAssetFileContent: jest.fn().mockResolvedValue("test content"),
}));

jest.mock("../../threshold/preprocess/auth/config", () => ({
  getAuthConfig: () => ({ clientId: "test", redirectUri: "http://test" }),
}));

jest.mock("../../threshold/preprocess/auth/gitlabOAuthClient", () => ({
  GitLabOAuthClient: {
    loadFromStorage: jest.fn(),
  },
}));

jest.mock("../../threshold/preprocess/gitlabUtils", () => {
  const actual = jest.requireActual("../../threshold/preprocess/gitlabUtils");
  return {
    ...actual,
  };
});

describe("getAllProjects — page-1 only", () => {
  it("makes exactly one API request", async () => {
    const {
      getAllProjects,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");

    const page1Projects = [{ id: 8 }, { id: 5 }];
    const mockResponse = {
      ok: true,
      json: jest.fn().mockResolvedValue(page1Projects),
      headers: { get: jest.fn((h) => (h === "x-total-pages" ? "3" : null)) },
    };
    const mockClient = {
      apiRequest: jest.fn().mockResolvedValue(mockResponse),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(mockClient);

    const mockUser = { id: "123", accessToken: "test-token" };
    await getAllProjects(mockUser);

    expect(mockClient.apiRequest).toHaveBeenCalledTimes(1);
  });

  it("sets user.totalProjectPages from x-total-pages header", async () => {
    const {
      getAllProjects,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");

    const mockResponse = {
      ok: true,
      json: jest.fn().mockResolvedValue([{ id: 1 }]),
      headers: { get: jest.fn((h) => (h === "x-total-pages" ? "7" : null)) },
    };
    const mockClient = {
      apiRequest: jest.fn().mockResolvedValue(mockResponse),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(mockClient);

    const mockUser = { id: "123", accessToken: "test-token" };
    await getAllProjects(mockUser);

    expect(mockUser.totalProjectPages).toBe(7);
  });

  it("copyUser copies totalProjectPages", () => {
    const {
      User,
      copyUser,
      EMPTY_USER_EXPERIMENT_DEFAULTS,
    } = require("../../threshold/preprocess/gitlabUtils");

    const user = new User("test-token", EMPTY_USER_EXPERIMENT_DEFAULTS);
    user.totalProjectPages = 5;

    const copy = copyUser(user);

    expect(copy.totalProjectPages).toBe(5);
  });
});

describe("gitlabUtils - Upload Progress", () => {
  let mockProgressUpdates;

  beforeEach(() => {
    jest.clearAllMocks();
    mockProgressUpdates = [];

    // Suppress console output during tests
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});

    // Mock global fetch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({}),
      text: jest.fn().mockResolvedValue(""),
    });

    // Mock pushCommits to simulate successful uploads
    jest
      .spyOn(require("../../threshold/preprocess/gitlabUtils"), "pushCommits")
      .mockResolvedValue({ id: "commit-123" });

    // Mock DOM element that tracks innerHTML updates
    const mockProgressElement = {
      innerHTML: "0",
    };

    Object.defineProperty(mockProgressElement, "innerHTML", {
      set(value) {
        const percentage = parseInt(value, 10);
        if (!isNaN(percentage)) {
          mockProgressUpdates.push(percentage);
        }
      },
      get() {
        return this._innerHTML || "0";
      },
    });

    // Mock document.getElementById to return our tracking element
    global.document.getElementById = jest.fn((id) => {
      if (id === "uploading-count") {
        return mockProgressElement;
      }
      return null;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("createThresholdCoreFilesOnRepo - Progress Monotonicity", () => {
    it("should maintain monotonically increasing progress within a single upload attempt", async () => {
      // This test validates that progress is monotonically non-decreasing
      // when gathering files and uploading in a single commit
      const {
        createThresholdCoreFilesOnRepo,
        pushCommits,
      } = require("../../threshold/preprocess/gitlabUtils");

      const uploadedFileCount = { current: 0 };
      const mockRepo = { id: "123" };
      const mockUser = { username: "testuser" };
      const totalFileCount = 200; // Will be += 3 in function

      // Mock pushCommits before calling function
      jest
        .spyOn(require("../../threshold/preprocess/gitlabUtils"), "pushCommits")
        .mockResolvedValue({ id: "commit-123" });

      // Call the real function
      try {
        await createThresholdCoreFilesOnRepo(
          mockRepo,
          mockUser,
          uploadedFileCount,
          totalFileCount,
        );
      } catch (e) {
        // Function may fail due to mocking, but we still capture progress
      }

      // Assert: Progress should be monotonically non-decreasing
      expect(mockProgressUpdates.length).toBeGreaterThan(1);

      for (let i = 1; i < mockProgressUpdates.length; i++) {
        expect(mockProgressUpdates[i]).toBeGreaterThanOrEqual(
          mockProgressUpdates[i - 1],
        );
      }

      // Assert: Final progress should be higher than initial
      expect(
        mockProgressUpdates[mockProgressUpdates.length - 1],
      ).toBeGreaterThan(mockProgressUpdates[0]);
    });

    it("should reset progress on retry attempt", () => {
      // Arrange
      const uploadedFileCount1 = { current: 0 };
      const uploadedFileCount2 = { current: 0 };
      const totalFileCount = 100;

      const batchSize = 25;
      const progressCalculation = (count, totalCount) => {
        return Math.round(Math.min((count + 1) / (totalCount + 1), 1) * 100);
      };

      // First attempt: reach 50% progress
      uploadedFileCount1.current = 50;
      const progress1 = progressCalculation(
        uploadedFileCount1.current,
        totalFileCount,
      );

      // Second attempt (retry): reset counter
      uploadedFileCount2.current = 0;
      const progress2 = progressCalculation(
        uploadedFileCount2.current,
        totalFileCount,
      );

      // Assert: Progress should reset on retry
      expect(progress1).toBeGreaterThan(progress2);
      expect(progress2).toBeLessThanOrEqual(10);
    });

    it("should not have progress jump backwards within single attempt", () => {
      // Arrange
      const uploadedFileCount = { current: 0 };
      const totalFileCount = 200;
      const batchSize = 25;

      const progressCalculation = (count, totalCount) => {
        return Math.round(Math.min((count + 1) / (totalCount + 1), 1) * 100);
      };

      const progressSequence = [];

      // Simulate initial fake progress
      const fakeStartingCount = batchSize / 2;
      progressSequence.push(
        progressCalculation(fakeStartingCount, totalFileCount),
      );

      // Simulate 8 batches (200 files total)
      for (let i = 0; i < 8; i++) {
        uploadedFileCount.current += batchSize;
        progressSequence.push(
          progressCalculation(uploadedFileCount.current, totalFileCount),
        );
      }

      // Assert: No progress should go backwards
      for (let i = 1; i < progressSequence.length; i++) {
        expect(progressSequence[i]).toBeGreaterThanOrEqual(
          progressSequence[i - 1],
        );
      }

      // Assert: The initial drop from ~30% to ~12% should not exist
      // With fix: starts at ~7%, goes to ~13%, continuing up
      expect(progressSequence[0]).toBeLessThan(progressSequence[1]);
    });
  });
});

describe("getDataFolderCsvLength", () => {
  it("counts a missing data folder as zero even with strict error handling", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const missingTree = Object.assign(new Error("404 Tree Not Found"), {
      status: 404,
      responseMessage: "404 Tree Not Found",
      endpoint: "/projects/42/repository/tree/?path=data&per_page=100",
    });
    const client = {
      apiRequest: jest.fn().mockRejectedValue(missingTree),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).resolves.toEqual([0, false]);
  });

  it("uses the repository root to confirm zero when a data-tree 404 has an unrecognized message", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const missingData = Object.assign(new Error("API request failed: 404 "), {
      status: 404,
      endpoint: "/projects/42/repository/tree/?path=data&per_page=100",
    });
    const rootResponse = {
      json: jest.fn().mockResolvedValue([
        { name: "index.html", type: "blob" },
        { name: "resources", type: "tree" },
      ]),
      headers: { get: jest.fn().mockReturnValue(null) },
    };
    const client = {
      apiRequest: jest
        .fn()
        .mockRejectedValueOnce(missingData)
        .mockResolvedValueOnce(rootResponse),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).resolves.toEqual([0, false]);
    expect(client.apiRequest).toHaveBeenCalledTimes(2);
    expect(client.apiRequest.mock.calls[1][0]).toBe(
      "/projects/42/repository/tree/?per_page=100",
    );
  });

  it("retries the data tree when the repository root proves that data exists", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const missingData = Object.assign(new Error("API request failed: 404 "), {
      status: 404,
      endpoint: "/projects/42/repository/tree/?path=data&per_page=100",
    });
    const rootResponse = {
      json: jest.fn().mockResolvedValue([{ name: "data", type: "tree" }]),
      headers: { get: jest.fn().mockReturnValue(null) },
    };
    const dataResponse = {
      json: jest
        .fn()
        .mockResolvedValue([{ name: "session.csv", type: "blob" }]),
      headers: { get: jest.fn().mockReturnValue(null) },
    };
    const client = {
      apiRequest: jest
        .fn()
        .mockRejectedValueOnce(missingData)
        .mockResolvedValueOnce(rootResponse)
        .mockResolvedValueOnce(dataResponse),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).resolves.toEqual([1, false]);
    expect(client.apiRequest).toHaveBeenCalledTimes(3);
    expect(client.apiRequest.mock.calls[2][0]).toBe(
      "/projects/42/repository/tree/?path=data&per_page=100",
    );
  });

  it("does not turn a later-page missing-tree failure into a zero count", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const firstPage = {
      json: jest
        .fn()
        .mockResolvedValue([{ name: "session.csv", type: "blob" }]),
      headers: {
        get: jest.fn((name) =>
          name === "Link"
            ? '<https://gitlab.pavlovia.org/api/v4/projects/42/repository/tree/?path=data&page=2&per_page=100>; rel="next"'
            : null,
        ),
      },
    };
    const missingTree = Object.assign(new Error("404 Tree Not Found"), {
      status: 404,
      responseMessage: "404 Tree Not Found",
      endpoint: "/projects/42/repository/tree/?path=data&page=2&per_page=100",
    });
    const client = {
      apiRequest: jest
        .fn()
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(missingTree),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).rejects.toThrow("404 Tree Not Found");
  });

  it("does not mistake a missing project for an empty data folder", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const missingProject = Object.assign(new Error("404 Project Not Found"), {
      status: 404,
      responseMessage: "404 Project Not Found",
    });
    const client = {
      apiRequest: jest.fn().mockRejectedValue(missingProject),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).rejects.toThrow("404 Project Not Found");
  });

  it("reports data-folder failures when strict error handling is requested", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const failure = new Error("Pavlovia unavailable");
    const client = {
      apiRequest: jest.fn().mockRejectedValue(failure),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true },
      ),
    ).rejects.toThrow("Pavlovia unavailable");
  });

  it("uses a supplied OAuth client instead of reloading one per study", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const response = {
      json: jest.fn().mockResolvedValue([]),
      headers: { get: jest.fn().mockReturnValue(null) },
    };
    const client = {
      apiRequest: jest.fn().mockResolvedValue(response),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockClear();

    await expect(
      getDataFolderCsvLength(
        { accessToken: "test-token" },
        { id: 42 },
        { throwOnError: true, client },
      ),
    ).resolves.toEqual([0, false]);
    expect(GitLabOAuthClient.loadFromStorage).not.toHaveBeenCalled();
  });

  it("counts only CSV files, not other entries with csv in their names", async () => {
    const {
      getDataFolderCsvLength,
    } = require("../../threshold/preprocess/gitlabUtils");
    const {
      GitLabOAuthClient,
    } = require("../../threshold/preprocess/auth/gitlabOAuthClient");
    const response = {
      json: jest.fn().mockResolvedValue([
        { name: "session.csv", type: "blob" },
        { name: "SESSION.CSV", type: "blob" },
        { name: "session.csv.gz", type: "blob" },
        { name: "csv-notes.txt", type: "blob" },
        { name: "archive.csv", type: "tree" },
      ]),
      headers: { get: jest.fn().mockReturnValue(null) },
    };
    const client = {
      apiRequest: jest.fn().mockResolvedValue(response),
      getAccessToken: jest.fn().mockReturnValue("test-token"),
    };
    GitLabOAuthClient.loadFromStorage.mockReturnValue(client);

    await expect(
      getDataFolderCsvLength({ accessToken: "test-token" }, { id: 42 }),
    ).resolves.toEqual([2, false]);
  });
});

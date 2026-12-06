import {
  resolveProlificParticipantGroups,
  setProlificGroupResolution,
} from "../../threshold/preprocess/prolificMetadata";
import {
  prolificCreateDraft,
  getProlificAccount,
  getProlificStudySubmissions,
  downloadDemographicData,
} from "../components/prolificIntegration";
import {
  COMPLETION_CODE_ACTION,
  COMPLETION_CODE_TYPE,
} from "../components/prolificConstants";
import { getGlossary } from "../../threshold/parameters/glossaryRegistry";

jest.mock("../../threshold/parameters/glossaryRegistry", () => ({
  getGlossary: jest.fn(),
}));

// Mock global fetch
global.fetch = jest.fn();

describe("Prolific Integration - New Parameters", () => {
  let mockUser;
  let mockToken;
  let mockInternalName;
  let mockCompletionCode;
  let mockIncompatibleCode;
  let mockAbortedCode;
  let mockGlossaryData;

  beforeEach(() => {
    // Reset all mocks before each test
    jest.clearAllMocks();
    AbortSignal.timeout = () => new AbortController().signal;
    AbortSignal.any = (signals) => signals[0];

    // Setup default values
    mockToken = "test-prolific-token";
    mockGlossaryData = {
      glossary: {
        _online1Title: { default: "Default Title" },
        _online2Description: { default: "Default Description" },
      },
    };
    getGlossary.mockReturnValue(mockGlossaryData.glossary);
    mockInternalName = "TestExperiment";
    mockCompletionCode = "COMPLETED123";
    mockIncompatibleCode = "INCOMPATIBLE456";
    mockAbortedCode = "ABORTED789";

    // Setup base mock user
    mockUser = {
      currentExperiment: {
        titleOfStudy: "Test Study",
        descriptionOfStudy: "Test Description",
        experimentUrl: "https://example.com/experiment",
        _participantsHowMany: "10",
        _participantDurationMinutes: "30",
        _online2Pay: "5",
        _online2PayPerHour: "10",
        _online1InternalName: "",
        _online3DeviceKind: "desktop",
        _online3RequiredServices: "",
        _online4Location: "",
        _online4CustomAllowList: "",
        _online4CustomBlockList: "",
      },
    };

    // Mock fetch to return success
    global.fetch.mockResolvedValue({
      json: jest.fn().mockResolvedValue({
        status: "UNPUBLISHED",
        id: "test-study-id",
      }),
    });
  });

  // Resolve the studies POST among all fetch calls. When a participant-group
  // or screener name is set, prolificCreateDraft also issues GET requests, so
  // the POST is no longer guaranteed to be fetch.mock.calls[0].
  const getDraftRequestBody = () => {
    const postCall = global.fetch.mock.calls.find(
      (call) =>
        call[0] === "/.netlify/functions/prolific/studies/" &&
        call[1]?.method === "POST",
    );
    return JSON.parse(postCall[1].body);
  };

  describe("study creation errors", () => {
    const createDraft = () =>
      prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
      );
    const rejected = (status, detail) => ({
      error: {
        status,
        title: "The data supplied is either incomplete or not valid.",
        detail,
      },
    });
    const respond = (status, body) =>
      global.fetch.mockResolvedValue({
        ok: status < 400,
        status,
        json: async () => body,
      });

    it.each([400, 200])(
      "explains a nested duplicate-ID response (HTTP %s) while deduplicating the submitted blocklist",
      async (httpStatus) => {
        const id = "6980899c7847724b431b38ac";
        mockUser.currentExperiment._prolific3CustomBlockList = `${id}, ${id}`;
        respond(
          httpStatus,
          rejected(400, {
            3: {
              non_field_errors: [
                "Filter custom_blocklist requires unique values.",
              ],
            },
          }),
        );

        await expect(createDraft()).rejects.toThrow(
          "Prolific rejected _prolific3CustomBlockList in your spreadsheet.",
        );
        await expect(createDraft()).rejects.toThrow(
          "Filter custom_blocklist requires unique values.",
        );
        expect(getDraftRequestBody().filters).toContainEqual({
          filter_id: "custom_blocklist",
          selected_values: [id],
        });
      },
    );

    it("names the spreadsheet project parameter for an explicit field rejection", async () => {
      respond(400, rejected(400, { project: ["Invalid project ID."] }));
      await expect(createDraft()).rejects.toThrow(
        "Prolific rejected _prolific1ProjectID in your spreadsheet.",
      );
    });

    describe("when Prolific cannot find the project (HTTP 404)", () => {
      const notFound = {
        error: {
          status: 404,
          title:
            "The resource requested was not found or you do not have permissions.",
          detail:
            "The resource requested was not found or you do not have permissions.",
          error_code: 140401,
        },
      };
      // The studies POST fails; the account lookup that follows answers with
      // the given body.
      const respondNotFound = (accountBody) =>
        global.fetch.mockImplementation(async (url) =>
          url === "/.netlify/functions/prolific/users/me/"
            ? { ok: true, status: 200, json: async () => accountBody }
            : { ok: false, status: 404, json: async () => notFound },
        );

      beforeEach(() => {
        mockUser.currentExperiment.prolificWorkspaceProjectId = "project-123";
      });

      it("names the project and the scientist's Prolific account", async () => {
        respondNotFound({ id: "user-1", email: "scientist@example.com" });
        await expect(createDraft()).rejects.toThrow(
          [
            "Prolific couldn't create your study. Either your account isn't a member of the selected project, or the project ID is wrong.",
            "_prolific1ProjectID: project-123",
            "Check the ID in your spreadsheet. If it is correct, ask the project owner to add your Prolific account (scientist@example.com) to the project. Once you have access, try creating the study again.",
          ].join("\n"),
        );
      });

      it("marks the project id line for the popup to set apart", async () => {
        respondNotFound({ id: "user-1", email: "scientist@example.com" });
        await expect(createDraft()).rejects.toMatchObject({
          idLine: "_prolific1ProjectID: project-123",
        });
      });

      it("leaves the account out when its email cannot be read", async () => {
        respondNotFound(notFound);
        await expect(createDraft()).rejects.toThrow(
          "ask the project owner to add your Prolific account to the project.",
        );
      });
    });

    it("preserves other returned validation explanations", async () => {
      respond(400, rejected(400, { reward: ["Reward is too low."] }));
      await expect(createDraft()).rejects.toThrow("reward: Reward is too low.");
    });

    it("does not mislabel authentication errors as blocklist errors", async () => {
      respond(401, { error: { status: 401, detail: "Invalid token." } });
      await expect(createDraft()).rejects.toThrow("Invalid token.");
    });

    it("rejects a server error even if its body looks like a draft", async () => {
      respond(500, { status: "UNPUBLISHED", id: "unexpected" });
      await expect(createDraft()).rejects.toThrow();
    });

    it.each([null, {}, { status: "UNPUBLISHED" }])(
      "rejects an incomplete successful response: %j",
      async (body) => {
        respond(200, body);
        await expect(createDraft()).rejects.toThrow(
          "did not confirm a valid unpublished study",
        );
      },
    );

    it("explains an unreadable server response", async () => {
      global.fetch.mockResolvedValue({
        status: 502,
        ok: false,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      });
      await expect(createDraft()).rejects.toThrow(
        "unreadable response (HTTP 502)",
      );
    });

    it("reports network failures and warns that creation is uncertain", async () => {
      global.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
      await expect(createDraft()).rejects.toThrow(
        "a draft may have been created even though its response was not received",
      );
    });
  });

  // Mock fetch so participant-group name->id resolution succeeds, while the
  // studies POST still resolves to a successful draft.
  const mockParticipantGroups = (groups) => {
    global.fetch.mockImplementation((url) => {
      if (url.includes("participant-groups")) {
        return Promise.resolve({
          json: () => Promise.resolve({ results: groups }),
        });
      }
      return Promise.resolve({
        json: () =>
          Promise.resolve({ status: "UNPUBLISHED", id: "test-study-id" }),
      });
    });
  };

  it("G1 reuses compiled IDs for both actions without a second group request", async () => {
    const config = mockUser.currentExperiment;
    config._prolific2CompletionPathAddToGroup = "testGroup";
    config._prolific2AbortedAddToGroup = "TESTGROUP";
    mockParticipantGroups([{ id: "group-1", name: "testGroup" }]);
    const ids = await resolveProlificParticipantGroups(
      mockToken,
      undefined,
      "testGroup",
      "TESTGROUP",
    );
    setProlificGroupResolution(config, mockToken, ids);
    await prolificCreateDraft(
      config,
      mockInternalName,
      mockCompletionCode,
      mockIncompatibleCode,
      mockAbortedCode,
      mockToken,
    );
    expect(
      global.fetch.mock.calls.filter(([url]) =>
        url.includes("participant-groups"),
      ),
    ).toHaveLength(1);
    const payload = getDraftRequestBody();
    for (const type of [
      COMPLETION_CODE_TYPE.COMPLETED,
      COMPLETION_CODE_TYPE.ABORTED,
    ]) {
      expect(
        payload.completion_codes.find((c) => c.code_type === type).actions,
      ).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: "group-1",
      });
    }
    expect(JSON.stringify(config)).not.toContain("group-1");
    expect(JSON.stringify(config)).not.toContain(mockToken);
  });

  it("G12 preserves the validated action and sends only one POST when Prolific rejects a deleted group", async () => {
    const config = mockUser.currentExperiment;
    config._prolific2CompletionPathAddToGroup = "testGroup";
    setProlificGroupResolution(config, mockToken, {
      completionId: "deleted-group",
    });
    global.fetch.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: {
          status: 400,
          detail: {
            participant_group: ["Participant group no longer exists."],
          },
        },
      }),
    });
    await expect(
      prolificCreateDraft(
        config,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
      ),
    ).rejects.toThrow("Participant group no longer exists");
    const postCalls = global.fetch.mock.calls.filter(
      ([, options]) => options?.method === "POST",
    );
    expect(postCalls).toHaveLength(1);
    expect(
      getDraftRequestBody().completion_codes.find(
        (c) => c.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      ).actions,
    ).toContainEqual({
      action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      participant_group: "deleted-group",
    });
    expect(
      global.fetch.mock.calls.some(([url]) =>
        url.includes("participant-groups"),
      ),
    ).toBe(false);
  });

  it("G7 resolves fresh IDs after the scientist token changes", async () => {
    const config = mockUser.currentExperiment;
    config.prolificWorkspaceProjectId = "project-1";
    config._prolific2CompletionPathAddToGroup = "testGroup";
    setProlificGroupResolution(config, mockToken, {
      completionId: "old-account-group",
    });
    global.fetch.mockImplementation(async (url) => {
      if (url.includes("prolific-access"))
        return { ok: true, json: async () => ({ status: "disabled" }) };
      if (url.includes("participant-groups"))
        return {
          ok: true,
          json: async () => ({
            results: [{ id: "new-account-group", name: "testGroup" }],
          }),
        };
      return {
        ok: true,
        json: async () => ({ status: "UNPUBLISHED", id: "draft-1" }),
      };
    });
    await prolificCreateDraft(
      config,
      mockInternalName,
      mockCompletionCode,
      mockIncompatibleCode,
      mockAbortedCode,
      "new-token",
    );
    expect(
      global.fetch.mock.calls.filter(([url]) =>
        url.includes("participant-groups"),
      ),
    ).toHaveLength(1);
    expect(global.fetch.mock.calls[0][0]).toBe(
      "/.netlify/functions/prolific-access",
    );
    expect(
      global.fetch.mock.calls.every(
        ([, options]) => options.headers.authorization === "Token new-token",
      ),
    ).toBe(true);
    const payload = getDraftRequestBody();
    expect(
      payload.completion_codes.find(
        (c) => c.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      ).actions,
    ).toContainEqual({
      action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      participant_group: "new-account-group",
    });
    expect(JSON.stringify(payload)).not.toContain("old-account-group");
  });

  it("G9 checks access then resolves saved-study groups in the selected project", async () => {
    const config = mockUser.currentExperiment;
    config.prolificWorkspaceProjectId = "opaque/project";
    config._prolific2CompletionPathAddToGroup = "testGroup";
    global.fetch.mockImplementation(async (url) => {
      if (url.includes("prolific-access"))
        return { ok: true, json: async () => ({ status: "disabled" }) };
      if (url.includes("participant-groups"))
        return {
          ok: true,
          json: async () => ({
            results: [{ id: "group-1", name: "testGroup" }],
          }),
        };
      return {
        ok: true,
        json: async () => ({ status: "UNPUBLISHED", id: "study-1" }),
      };
    });
    await prolificCreateDraft(
      config,
      mockInternalName,
      mockCompletionCode,
      mockIncompatibleCode,
      mockAbortedCode,
      mockToken,
    );
    expect(global.fetch.mock.calls[0][0]).toBe(
      "/.netlify/functions/prolific-access",
    );
    expect(global.fetch.mock.calls[1][0]).toContain(
      "project_id=opaque%2Fproject",
    );
    expect(getDraftRequestBody().project).toBe("opaque/project");
  });

  it("G5 nonmembership prevents group reads and draft writes", async () => {
    const config = mockUser.currentExperiment;
    config.prolificWorkspaceProjectId = "project-1";
    config._prolific2CompletionPathAddToGroup = "testGroup";
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "nonmember",
        projectId: "project-1",
        ownerEmail: "owner@example.test",
        requesterEmail: "scientist@example.test",
      }),
    });
    await expect(
      prolificCreateDraft(
        config,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
      ),
    ).rejects.toThrow();
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      "/.netlify/functions/prolific-access",
    ]);
  });

  it("G5 blocks draft POST when a configured group lookup fails", async () => {
    mockUser.currentExperiment._prolific2CompletionPathAddToGroup = "testGroup";
    global.fetch.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: "Rejected query" }),
    });
    await expect(
      prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
      ),
    ).rejects.toThrow();
    expect(
      global.fetch.mock.calls.filter(
        ([, options]) => options?.method === "POST",
      ),
    ).toHaveLength(0);
  });

  it("G8 blocks draft POST after the active context changes during metadata reads", async () => {
    mockUser.currentExperiment._prolific2CompletionPathAddToGroup = "testGroup";
    let finish;
    global.fetch.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    let current = true;
    const pending = prolificCreateDraft(
      mockUser,
      mockInternalName,
      mockCompletionCode,
      mockIncompatibleCode,
      mockAbortedCode,
      mockToken,
      () => current,
    );
    await Promise.resolve();
    current = false;
    finish({
      ok: true,
      json: async () => ({ results: [{ id: "group-1", name: "testGroup" }] }),
    });
    await expect(pending).rejects.toThrow();
    expect(
      global.fetch.mock.calls.filter(
        ([, options]) => options?.method === "POST",
      ),
    ).toHaveLength(0);
  });

  describe("_prolific2CompletionPath Parameter", () => {
    it("should default to AUTOMATICALLY_APPROVE when _prolific2CompletionPath is not set", async () => {
      // Don't set _prolific2CompletionPath, should default to approveAndPay
      const result = await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      expect(global.fetch).toHaveBeenCalledWith(
        "/.netlify/functions/prolific/studies/",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
            authorization: `Token ${mockToken}`,
          }),
        }),
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      // Find the COMPLETED code completion_code entry
      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode).toBeDefined();
      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
      });
    });

    it("should set MANUALLY_REVIEW when _prolific2CompletionPath is 'manuallyReview'", async () => {
      mockUser.currentExperiment._prolific2CompletionPath = "manuallyReview";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
      });
    });

    it("should set AUTOMATICALLY_APPROVE when _prolific2CompletionPath is 'approveAndPay'", async () => {
      mockUser.currentExperiment._prolific2CompletionPath = "approveAndPay";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
      });
    });

    it("should set REQUEST_RETURN when _prolific2CompletionPath is 'requestAReturn'", async () => {
      mockUser.currentExperiment._prolific2CompletionPath = "requestAReturn";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
      });
    });
  });

  describe("_prolific2CompletionPathAddToGroup Parameter", () => {
    it("should not add participant group action when _prolific2CompletionPathAddToGroup is empty", async () => {
      mockUser.currentExperiment._prolific2CompletionPathAddToGroup = "";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      // Should only have one action (the completion action, not the group action)
      const groupActions = completedCode.actions.filter(
        (action) =>
          action.action === COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      );

      expect(groupActions).toHaveLength(0);
    });

    it("should not add participant group action when _prolific2CompletionPathAddToGroup is not set", async () => {
      // Don't set the parameter at all
      delete mockUser.currentExperiment._prolific2CompletionPathAddToGroup;

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      const groupActions = completedCode.actions.filter(
        (action) =>
          action.action === COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      );

      expect(groupActions).toHaveLength(0);
    });

    it("should add participant group action when _prolific2CompletionPathAddToGroup is specified", async () => {
      const groupName = "Completed Group";
      const groupId = "test-group-id-123";
      mockUser.currentExperiment._prolific2CompletionPathAddToGroup = groupName;
      mockParticipantGroups([{ id: groupId, name: groupName }]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: groupId,
      });
    });

    it("should trim whitespace from _prolific2CompletionPathAddToGroup", async () => {
      const groupName = "Completed Group";
      const groupId = "test-group-id-456";
      mockUser.currentExperiment._prolific2CompletionPathAddToGroup = `  ${groupName}  `;
      mockParticipantGroups([{ id: groupId, name: groupName }]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: groupId,
      });
    });
  });

  describe("_prolific2Aborted Parameter", () => {
    it("should default to REQUEST_RETURN when _prolific2Aborted is not set", async () => {
      // Don't set _prolific2Aborted, should default to requestAReturn
      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode).toBeDefined();
      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
        return_reason: "Study aborted",
      });
    });

    it("should set REQUEST_RETURN when _prolific2Aborted is 'requestAReturn'", async () => {
      mockUser.currentExperiment._prolific2Aborted = "requestAReturn";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
        return_reason: "Study aborted",
      });
    });

    it("should set AUTOMATICALLY_APPROVE when _prolific2Aborted is 'approveAndPay'", async () => {
      mockUser.currentExperiment._prolific2Aborted = "approveAndPay";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
      });
    });

    it("should set MANUALLY_REVIEW when _prolific2Aborted is 'manuallyReview'", async () => {
      mockUser.currentExperiment._prolific2Aborted = "manuallyReview";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
      });
    });

    it("should default to REQUEST_RETURN for invalid _prolific2Aborted value", async () => {
      mockUser.currentExperiment._prolific2Aborted = "invalidValue";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
        return_reason: "Study aborted",
      });
    });
  });

  describe("_prolific2AbortedAddToGroup Parameter", () => {
    it("should not add participant group action when _prolific2AbortedAddToGroup is empty", async () => {
      mockUser.currentExperiment._prolific2AbortedAddToGroup = "";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      const groupActions = abortedCode.actions.filter(
        (action) =>
          action.action === COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      );

      expect(groupActions).toHaveLength(0);
    });

    it("should not add participant group action when _prolific2AbortedAddToGroup is not set", async () => {
      delete mockUser.currentExperiment._prolific2AbortedAddToGroup;

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      const groupActions = abortedCode.actions.filter(
        (action) =>
          action.action === COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      );

      expect(groupActions).toHaveLength(0);
    });

    it("should add participant group action when _prolific2AbortedAddToGroup is specified", async () => {
      const groupName = "Aborted Group";
      const groupId = "aborted-group-id-123";
      mockUser.currentExperiment._prolific2AbortedAddToGroup = groupName;
      mockParticipantGroups([{ id: groupId, name: groupName }]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: groupId,
      });
    });

    it("should trim whitespace from _prolific2AbortedAddToGroup", async () => {
      const groupName = "Aborted Group";
      const groupId = "aborted-group-id-456";
      mockUser.currentExperiment._prolific2AbortedAddToGroup = `  ${groupName}  `;
      mockParticipantGroups([{ id: groupId, name: groupName }]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: groupId,
      });
    });
  });

  describe("Combined Parameter Tests", () => {
    it("should correctly handle both completion path and group for completed participants", async () => {
      const completionGroupName = "Completed Group";
      const completionGroupId = "completion-group-789";
      mockUser.currentExperiment._prolific2CompletionPath = "manuallyReview";
      mockUser.currentExperiment._prolific2CompletionPathAddToGroup =
        completionGroupName;
      mockParticipantGroups([
        { id: completionGroupId, name: completionGroupName },
      ]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );

      // Should have both actions
      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
      });
      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: completionGroupId,
      });
      expect(completedCode.actions).toHaveLength(2);
    });

    it("should correctly handle both aborted path and group for aborted participants", async () => {
      const abortedGroupName = "Aborted Group";
      const abortedGroupId = "aborted-group-999";
      mockUser.currentExperiment._prolific2Aborted = "approveAndPay";
      mockUser.currentExperiment._prolific2AbortedAddToGroup = abortedGroupName;
      mockParticipantGroups([{ id: abortedGroupId, name: abortedGroupName }]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );

      // Should have both actions
      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
      });
      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: abortedGroupId,
      });
      expect(abortedCode.actions).toHaveLength(2);
    });

    it("should handle all four parameters simultaneously", async () => {
      const completionGroupName = "Completed Group";
      const abortedGroupName = "Aborted Group";
      const completionGroupId = "completion-all-test";
      const abortedGroupId = "aborted-all-test";

      mockUser.currentExperiment._prolific2CompletionPath = "requestAReturn";
      mockUser.currentExperiment._prolific2CompletionPathAddToGroup =
        completionGroupName;
      mockUser.currentExperiment._prolific2Aborted = "manuallyReview";
      mockUser.currentExperiment._prolific2AbortedAddToGroup = abortedGroupName;
      mockParticipantGroups([
        { id: completionGroupId, name: completionGroupName },
        { id: abortedGroupId, name: abortedGroupName },
      ]);

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = getDraftRequestBody();

      // Verify completed code actions
      const completedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.COMPLETED,
      );
      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
      });
      expect(completedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: completionGroupId,
      });

      // Verify aborted code actions
      const abortedCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.ABORTED,
      );
      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
      });
      expect(abortedCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
        participant_group: abortedGroupId,
      });
    });
  });

  describe("INCOMPATIBLE_DEVICE Completion Code", () => {
    it("should always set REQUEST_RETURN for incompatible device code", async () => {
      // Set various completion paths, but incompatible should always be REQUEST_RETURN
      mockUser.currentExperiment._prolific2CompletionPath = "approveAndPay";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const callArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(callArgs[1].body);

      const incompatibleCode = requestBody.completion_codes.find(
        (code) => code.code_type === COMPLETION_CODE_TYPE.INCOMPATIBLE_DEVICE,
      );

      expect(incompatibleCode).toBeDefined();
      expect(incompatibleCode.actions).toContainEqual({
        action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
        return_reason: "Incompatible device",
      });
    });
  });

  describe("_prolific3IncompatibilityReturn", () => {
    const createDraft = () =>
      prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
      );
    const incompatibleEntry = () =>
      getDraftRequestBody().completion_codes.find(
        (entry) => entry.code === mockIncompatibleCode,
      );

    it.each([undefined, "", "customPath"])(
      "uses the Device incompatible return path for %p",
      async (mode) => {
        mockUser.currentExperiment._prolific3IncompatibilityReturn = mode;
        mockUser.currentExperiment._prolific3IncompatibilityPayment = "0.25";
        await createDraft();
        expect(incompatibleEntry()).toEqual({
          code: mockIncompatibleCode,
          code_type: COMPLETION_CODE_TYPE.INCOMPATIBLE_DEVICE,
          actions: [
            {
              action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
              return_reason: "Incompatible device",
            },
          ],
        });
      },
    );

    it("screens out with the glossary defaults of $0.50 and one slot per participant", async () => {
      mockUser.currentExperiment._prolific3IncompatibilityReturn = "screenOut";
      await createDraft();
      expect(incompatibleEntry()).toEqual({
        code: mockIncompatibleCode,
        code_type: COMPLETION_CODE_TYPE.SCREENED_OUT,
        actions: [
          {
            action: COMPLETION_CODE_ACTION.FIXED_SCREEN_OUT_PAYMENT,
            fixed_screen_out_reward: 50,
            slots: 10,
          },
        ],
      });
    });

    it.each([
      ["1.1", 11],
      ["0.01", 1],
      ["2.55", 26],
    ])(
      "rounds _prolific3IncompatibilityMaxProportion %s of 10 participants up to %i slots",
      async (proportion, slots) => {
        Object.assign(mockUser.currentExperiment, {
          _prolific3IncompatibilityReturn: "screenOut",
          _prolific3IncompatibilityPayment: "0.3",
          _prolific3IncompatibilityMaxProportion: proportion,
        });
        await createDraft();
        expect(incompatibleEntry().actions[0]).toMatchObject({
          fixed_screen_out_reward: 30,
          slots,
        });
      },
    );

    it.each([
      [
        { _prolific3IncompatibilityReturn: "screenout" },
        /_prolific3IncompatibilityReturn must be customPath or screenOut/,
      ],
      [
        { _prolific3IncompatibilityPayment: "free" },
        /_prolific3IncompatibilityPayment must be a positive amount/,
      ],
      [
        { _prolific3IncompatibilityPayment: "10" },
        /_prolific3IncompatibilityPayment \(10\.00 USD\) must be less than the study payment \(10\.00 USD\)/,
      ],
      [
        { _prolific3IncompatibilityMaxProportion: "0" },
        /_prolific3IncompatibilityMaxProportion must be a positive number/,
      ],
    ])(
      "blocks draft creation for invalid settings %j",
      async (settings, message) => {
        Object.assign(
          mockUser.currentExperiment,
          { _prolific3IncompatibilityReturn: "screenOut" },
          settings,
        );
        await expect(createDraft()).rejects.toThrow(message);
        expect(global.fetch).not.toHaveBeenCalled();
      },
    );

    it.each([
      [
        "Fixed screen out payment is not available for this workspace.",
        /rejected _prolific3IncompatibilityReturn.*\n[\s\S]*set _prolific3IncompatibilityReturn to customPath/,
      ],
      [
        "fixed_screen_out_reward: Must be at least 14.",
        /rejected _prolific3IncompatibilityPayment/,
      ],
      [
        "slots: Must be at least 1.",
        /rejected _prolific3IncompatibilityMaxProportion/,
      ],
    ])(
      "names the spreadsheet parameter when Prolific says %j",
      async (detail, message) => {
        mockUser.currentExperiment._prolific3IncompatibilityReturn =
          "screenOut";
        global.fetch.mockResolvedValue({
          ok: false,
          status: 400,
          json: async () => ({ error: { status: 400, detail } }),
        });
        await expect(createDraft()).rejects.toThrow(message);
      },
    );
  });

  describe("glossaryData fallback defaults", () => {
    it("uses glossaryData title default when titleOfStudy is empty", async () => {
      mockUser.currentExperiment.titleOfStudy = "";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.name).toBe("Default Title");
    });

    it("uses glossaryData description default when descriptionOfStudy is empty", async () => {
      mockUser.currentExperiment.descriptionOfStudy = "";

      await prolificCreateDraft(
        mockUser,
        mockInternalName,
        mockCompletionCode,
        mockIncompatibleCode,
        mockAbortedCode,
        mockToken,
        mockGlossaryData,
      );

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.description).toBe("Default Description");
    });
  });
});

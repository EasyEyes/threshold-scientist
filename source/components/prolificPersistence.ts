import { Buffer } from "buffer";
import { GitLabOAuthClient } from "../../threshold/preprocess/auth/gitlabOAuthClient";
import { getAuthConfig } from "../../threshold/preprocess/auth/config";
import {
  commitMessages,
  defaultBranch,
  pushCommits,
} from "../../threshold/preprocess/gitlabUtils";
import type {
  ICommitAction,
  Repository,
  User,
} from "../../threshold/preprocess/gitlabUtils";
import { encodeGitlabFilePath } from "../../threshold/preprocess/fileUtils";
import { captureError } from "../sentry";
import { PROLIFIC_STUDY_CONFIG_PATH } from "./prolificStudyConfig";

export const generateAndUploadCompletionURL = async (
  repository: { id: string | number },
  prolificWorkspaceModeBool = true,
) => {
  const code = String(Math.floor(Math.random() * (999 - 100) + 100));
  const characters =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const generateCode = (length: number) =>
    Array.from({ length }, () =>
      characters.charAt(Math.floor(Math.random() * characters.length)),
    ).join("");
  const incompatibleCompletionCode = generateCode(7);
  const abortedCompletionCode = generateCode(6);
  const content = [
    "name,Prolific",
    `code,${code}`,
    `incompatible-completion-code,${incompatibleCompletionCode}`,
    `aborted-completion-code,${abortedCompletionCode}`,
    `url,https://app.prolific.com/submissions/complete?cc=${code}`,
    `prolificWorkspace,${prolificWorkspaceModeBool}`,
  ].join("\n");

  const client = GitLabOAuthClient.loadFromStorage(
    getAuthConfig().clientId,
    getAuthConfig().redirectUri,
  );
  if (!client) throw new Error("Not authenticated");
  const repositoryPath = `/projects/${repository.id}/repository`;
  const existing = await client.apiRequest(
    `${repositoryPath}/files/recruitmentServiceConfig%2Ecsv?ref=${defaultBranch}`,
    { expectedStatuses: [404] },
  );
  try {
    await client.apiRequest(`${repositoryPath}/commits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        branch: defaultBranch,
        commit_message: commitMessages.addRecruitmentService,
        actions: [
          {
            action: existing.ok ? "update" : "create",
            file_path: "recruitmentServiceConfig.csv",
            content,
          },
        ],
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Pavlovia could not save the Prolific completion codes. ${message}`,
    );
  }
  return { code, incompatibleCompletionCode, abortedCompletionCode };
};

/**
 * stores prolific study-id on specified gitlab repository
 * @param gitlabRepo target repository
 * @param user gitlabRepo is owned by this user
 */
export const createProlificStudyIdFile = async (
  gitlabRepo: Repository,
  user: User,
  studyId: string,
): Promise<void> => {
  const commitActionList: ICommitAction[] = [];

  commitActionList.push({
    action: "create",
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    file_path: "ProlificStudyId.txt",
    content: studyId,
  });

  try {
    return await pushCommits(
      user,
      gitlabRepo,
      commitActionList,
      commitMessages.addProlificStudyId,
      defaultBranch,
      false,
    );
  } catch (error: any) {
    throw new Error(
      `Pavlovia could not save ProlificStudyId.txt. ${
        error.message || String(error)
      }`,
    );
  }
};

export const getProlificStudyConfig = async (user: User, id: any) => {
  if (!id) return null;

  const client = GitLabOAuthClient.loadFromStorage(
    getAuthConfig().clientId,
    getAuthConfig().redirectUri,
  );
  if (!client) throw new Error("Not authenticated");

  try {
    const encodedPath = encodeGitlabFilePath(PROLIFIC_STUDY_CONFIG_PATH);
    const response = await client.apiRequest(
      `/projects/${id}/repository/files/${encodedPath}/raw?ref=${defaultBranch}`,
      { expectedStatuses: [404] },
    );
    if (!response.ok) return null;

    return JSON.parse(await response.text());
  } catch (error) {
    captureError(
      error instanceof Error ? error : new Error(String(error)),
      "Reading saved Prolific study settings",
    );
    return null;
  }
};

// fetch prolific study-id
export const getProlificStudyId = async (user: User, id: any) => {
  if (!id) {
    return "";
  }
  const prolificStudyClient = GitLabOAuthClient.loadFromStorage(
    getAuthConfig().clientId,
    getAuthConfig().redirectUri,
  );
  if (!prolificStudyClient) throw new Error("Not authenticated");

  const rawStudy = await prolificStudyClient
    .apiRequest(
      `/projects/${id}/repository/files/ProlificStudyId.txt/raw?ref=master`,
      { expectedStatuses: [404] },
    )
    .catch((error: unknown) => {
      throw new Error(
        `Pavlovia could not read ProlificStudyId.txt. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  if (rawStudy.status === 404) return "";
  const studyId = (await rawStudy.text()).trim();
  if (!rawStudy.ok || !/^[a-z0-9_-]+$/iu.test(studyId))
    throw new Error("Pavlovia returned an invalid ProlificStudyId.txt file.");
  return studyId;
};

export const getRecruitmentServiceConfig = async (
  repositoryId: string,
): Promise<any> => {
  const recruitmentClient = GitLabOAuthClient.loadFromStorage(
    getAuthConfig().clientId,
    getAuthConfig().redirectUri,
  );
  if (!recruitmentClient) throw new Error("Not authenticated");

  let result;
  try {
    const response = await recruitmentClient.apiRequest(
      `/projects/${repositoryId}/repository/files/recruitmentServiceConfig%2Ecsv?ref=master`,
      { expectedStatuses: [404] },
    );

    if (!response.ok) return null;
    result = await response.json();
    if (typeof result?.content !== "string") {
      throw new Error(
        "Recruitment service config response is missing file content",
      );
    }
  } catch (error) {
    captureError(
      error instanceof Error ? error : new Error(String(error)),
      "Reading saved recruitment settings",
    );
    return null;
  }

  const fields = Buffer.from(result.content, "base64").toString().split("\n");

  const serviceInformation: {
    recruitmentServiceName: string | null;
    recruitmentServiceCompletionCode: string | null;
    recruitmentServiceURL: string | null;
    recruitmentProlificWorkspace: boolean | null;
  } = {
    recruitmentServiceName: null,
    recruitmentServiceCompletionCode: null,
    recruitmentServiceURL: null,
    recruitmentProlificWorkspace: true,
  };

  if (fields.length === 1) return serviceInformation;

  for (const field of fields) {
    const fieldDetail = field.split(",");
    switch (fieldDetail[0]) {
      case "name":
        serviceInformation.recruitmentServiceName = fieldDetail[1];
        break;
      case "code":
        serviceInformation.recruitmentServiceCompletionCode = fieldDetail[1];
        break;
      case "url":
        serviceInformation.recruitmentServiceURL = fieldDetail[1];
        break;
      case "prolificWorkspace":
        serviceInformation.recruitmentProlificWorkspace =
          fieldDetail[1] === "true"
            ? true
            : fieldDetail[1] === "false"
            ? false
            : null;
        break;
      default:
        break;
    }
  }

  return serviceInformation;
};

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
import { createResourcesRepo } from "../../threshold/preprocess/gitlabUtils";
import { searchProjectByName } from "../../threshold/preprocess/gitlabSearch";
import { resourcesRepoName } from "../../threshold/preprocess/constants";

const readTokenFile = async (repositoryId: string) => {
  const { clientId, redirectUri } = getAuthConfig();
  const client = GitLabOAuthClient.loadFromStorage(clientId, redirectUri);
  if (!client) throw new Error("Not authenticated");
  return client.apiRequest(
    `/projects/${repositoryId}/repository/files/PROLIFIC_TOKEN/raw?ref=${defaultBranch}`,
    { expectedStatuses: [404] },
  );
};

export const getProlificToken = async (user: User): Promise<string> => {
  const repository = await searchProjectByName(user, resourcesRepoName);
  if (!repository) return "";
  const response = await readTokenFile(repository.id);
  return response.ok ? (await response.text()).trim() : "";
};

export const createOrUpdateProlificToken = async (
  user: User,
  token: string,
): Promise<void> => {
  let easyEyesResourcesRepo: any = await searchProjectByName(
    user,
    resourcesRepoName,
  );
  if (!easyEyesResourcesRepo) {
    easyEyesResourcesRepo = await createResourcesRepo(user);
  }
  const commonResourcesRepo: Repository = { id: easyEyesResourcesRepo.id };
  const existingToken = await readTokenFile(commonResourcesRepo.id);

  const jsonFiles: ICommitAction[] = [
    {
      action: existingToken.ok ? "update" : "create",
      file_path: "PROLIFIC_TOKEN",
      content: token,
      encoding: "text",
    },
  ];

  return await pushCommits(
    user,
    commonResourcesRepo,
    jsonFiles,
    commitMessages.addProlificToken,
    defaultBranch,
  );
};

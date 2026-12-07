import { PROLIFIC_PARTICIPANT_GROUP_NOT_FOUND } from "../../threshold/preprocess/alerts";
import { checkProlificGroupAccess } from "./ProlificAccessAction";
import { resolveProlificParticipantGroups } from "./prolificMetadata";

const temporaryMessage =
  "Prolific is temporarily unavailable. The Compiler skipped validation of your Prolific settings. Recompile the study until this warning disappears.";

const skipped = (
  message,
  kind = "warning",
  parameter = "_online1RecruitmentService",
) => ({
  eligible: false,
  alerts: [
    {
      name: "Prolific validation",
      message,
      hint: "",
      context: "preprocessor",
      kind,
      parameters: [parameter],
    },
  ],
});

const temporarilyUnavailable = () => ({
  ...skipped(temporaryMessage),
  unavailable: true,
});

const validProject = (id) =>
  id &&
  id.length <= 256 &&
  id !== "." &&
  id !== ".." &&
  !/[/\\\u0000-\u001f\u007f]/u.test(id);

export async function validateProlificCompile(input, token, signal) {
  const { service, projectId, completionGroup, abortedGroup } = input;
  if (service !== "Prolific")
    return skipped(
      "The Compiler skipped Prolific settings because the study does not use Prolific recruitment.",
    );
  if (!token)
    return skipped(
      "Select Connect to Prolific and use its ? help to add a token, then compile again.",
      "error",
    );

  try {
    const valid = validProject(projectId);
    const access = await checkProlificGroupAccess(
      token,
      valid ? projectId : undefined,
      signal,
    );
    if (access.status === "invalid_token")
      return skipped(
        "Select Change Prolific token and use its ? help to replace the token, then compile again.",
        "error",
      );
    if (!valid && access.status === "authenticated")
      return skipped(
        "Enter a valid Prolific project ID and compile again.",
        "error",
        "_online2ProlificProjectID",
      );
    if (access.status === "nonmember")
      return skipped(
        "The Compiler skipped Prolific validation because your account does not have access to the selected project.",
      );
    if (access.status !== "member" || signal?.aborted)
      return temporarilyUnavailable();

    const groups =
      completionGroup || abortedGroup
        ? await resolveProlificParticipantGroups(
            token,
            projectId,
            completionGroup,
            abortedGroup,
            signal,
          )
        : undefined;
    if (signal?.aborted) return temporarilyUnavailable();
    return { eligible: true, alerts: [], groups };
  } catch (error) {
    if (error.category === "not_found" && !signal?.aborted) {
      const values = {
        _prolific2CompletionPathAddToGroup: completionGroup,
        _prolific2AbortedAddToGroup: abortedGroup,
      };
      return {
        eligible: true,
        alerts: error.parameters.map((parameter) =>
          PROLIFIC_PARTICIPANT_GROUP_NOT_FOUND(parameter, values[parameter]),
        ),
      };
    }
    return temporarilyUnavailable();
  }
}

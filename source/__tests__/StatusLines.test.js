import StatusLines from "../StatusLines";
import { isEmptyRepository } from "../repositoryState";

describe("StatusLines - empty repositories", () => {
  it("only classifies explicit GitLab empty-repository states as empty", () => {
    expect(isEmptyRepository({ empty_repo: true })).toBe(true);
    expect(isEmptyRepository({ default_branch: null })).toBe(true);
    expect(isEmptyRepository({ default_branch: "master" })).toBe(false);
    expect(isEmptyRepository({ id: 123 })).toBe(false);
  });

  it("leaves status requests to the scoped Running workflow", () => {
    expect(StatusLines.prototype.getProlificStudyStatus).toBeUndefined();
  });
});

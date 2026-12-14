import {
  createProlificExperimentUrl,
  createProlificStudyConfig,
} from "../components/prolificStudyConfig";

describe("createProlificStudyConfig", () => {
  it("copies only Prolific draft inputs and applies the compiled study URL", () => {
    const currentExperiment = {
      titleOfStudy: "Visual study",
      _online2Pay: "3.50",
      _prolific4Vision: "Normal",
      participantRecruitmentServiceCode: "do-not-persist",
      unrelatedSetting: "ignored",
      experimentUrl: "stale-url",
    };

    expect(
      createProlificStudyConfig(currentExperiment, {
        experimentUrl: "https://run.example/study",
      }),
    ).toEqual({
      titleOfStudy: "Visual study",
      _online2Pay: "3.50",
      _prolific4Vision: "Normal",
      experimentUrl: "https://run.example/study",
    });
  });
});

describe("createProlificExperimentUrl", () => {
  it("adds Prolific identifiers even when no recruitment service was selected during compilation", () => {
    expect(createProlificExperimentUrl("https://run.example/study")).toBe(
      "https://run.example/study?participant={{%PROLIFIC_PID%}}&study_id={{%STUDY_ID%}}&session={{%SESSION_ID%}}",
    );
  });
});

it.each([
  "Standard sample",
  "Balanced sample",
  "Representative sample UK",
  "Representative sample US",
])(
  "preserves distribution %s through saved configuration JSON",
  (distribution) => {
    const saved = createProlificStudyConfig({
      _prolific3StudyDistribution: distribution,
      _prolific3Location: "UK",
    });
    const reopened = JSON.parse(JSON.stringify(saved));
    expect(createProlificStudyConfig(reopened)).toEqual(saved);
    expect(reopened._prolific3StudyDistribution).toBe(distribution);
  },
);

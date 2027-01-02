// Where a study stands, shown in a gray box under the status lines once a
// file has been chosen: three stages on a track, Spreadsheet, Pavlovia
// repository, Prolific study to recruit online, each with its own facts. Every value
// is worked out by StatusLines.js and passed in. Styles:
// css/StatusLines.scss.
//
// The box holds only this three-column table. Device compatibility, the
// study's URL and Sound profiles are shown above it, in StatusLines.js.
import React from "react";

// "RUNNING MODE. Study ready to run online." -> ["RUNNING MODE", "Study ready
// to run online."]. Each part is shown on a row of its own. Text without a
// ". " is all second part.
const splitStatus = (text) => {
  const s = (text ?? "").toString().trim();
  const at = s.indexOf(". ");
  return at === -1 ? ["", s] : [s.slice(0, at), s.slice(at + 2)];
};

// Prolific's own words (the `status` field of its API) for a study that is
// not published yet. With any other word the study has been published:
// active, paused, awaiting review, completed, or a word Prolific adds later.
const PROLIFIC_NOT_PUBLISHED = ["unpublished", "scheduled", "publishing"];

// "3/10 in progress" -> { taken: 3, places: 10 }: how many of the study's
// places are taken. Text without such a count gives null.
const readCount = (text) => {
  const found = /(\d+)\s*\/\s*(\d+)/.exec((text ?? "").toString());
  return found ? { taken: Number(found[1]), places: Number(found[2]) } : null;
};

// A stage's heading row: its node, its name, and the track that runs on to
// the next stage and ends in an arrowhead. The node has three states: the
// step's number in gray when it is not started, the number in a green ring
// while it is under way, a green check when it is done. Everything else
// about a stage is said in words under it.
const StageHead = ({ name, children }) => (
  <div className="stage-head">
    <span className="stage-node" aria-hidden="true">
      {children}
    </span>
    <p className="stage-kicker">{name}</p>
    <span className="stage-line" aria-hidden="true"></span>
  </div>
);

// A row of the study's small table, as in the spreadsheet: a parameter's name
// in the first column and its value in the second, both in the same plain
// style. Nothing here is a control.
const Fact = ({ label, value, className = "" }) => (
  <div className={`stage-fact${className ? ` ${className}` : ""}`}>
    <dt>{label}</dt>
    <dd>{(value ?? "").toString()}</dd>
  </div>
);

// "28" -> "28 minutes". The unit is always written out. Text that is not a
// number ("unknown") is left as it is.
const withMinutes = (text) => {
  const t = (text ?? "").toString().trim();
  if (/^\d+(\.\d+)?$/.test(t))
    return `${t} ${Number(t) === 1 ? "minute" : "minutes"}`;
  if (t === "less than 1") return "less than 1 minute";
  return t;
};

// The two times of a study, from the text "EasyEyes=28, _online2Minutes=40".
// _online2Minutes is a parameter: the value the spreadsheet itself gives.
// EasyEyes is not: it is our own rough estimate, worked out from the table.
// A study compiled long ago may have only a bare number, which was that
// estimate.
const readTimes = (text) => {
  const times = { estimate: "", online2Minutes: null };
  (text ?? "")
    .toString()
    .split(", ")
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const at = part.indexOf("=");
      const name = at === -1 ? "" : part.slice(0, at).trim();
      const amount = (at === -1 ? part : part.slice(at + 1)).trim();
      if (name === "_online2Minutes") times.online2Minutes = amount;
      else times.estimate = amount;
    });
  return times;
};

// One line of what a stage says, in plain text. Each item has a row of its
// own, and none is highlighted.
const Row = ({ children }) =>
  children ? <p className="stage-row">{children}</p> : null;

const StudyStages = ({
  file,
  language,
  phrasesColumnName,
  minutes,
  pavlovia,
  pavloviaRunning,
  repoName,
  prolific,
  prolificName,
}) => {
  const [pavloviaMode, pavloviaText] = splitStatus(pavlovia);
  const [prolificMode, prolificText] = splitStatus(prolific);
  // Done: the spreadsheet is compiled (always, on this page); the Pavlovia
  // repository is in RUNNING mode; every place of the Prolific study is
  // taken ("10/10"), or Prolific calls the study completed. Active: the
  // Prolific study is published and has places left. Otherwise the step is
  // not started. Prolific's "Awaiting review" plays no part: a scientist
  // often cannot empty that list. "todo" grays a column that has nothing
  // yet.
  const pavloviaDone = !!pavlovia && !!pavloviaRunning;
  const prolificPublished =
    !!prolific && !PROLIFIC_NOT_PUBLISHED.includes(prolificMode.toLowerCase());
  const count = readCount(prolificText);
  const prolificDone =
    prolificPublished &&
    (prolificMode.toLowerCase() === "completed" ||
      (!!count && count.places > 0 && count.taken >= count.places));
  const prolificActive = prolificPublished && !prolificDone;
  const stageClass = (exists, done, active = false) =>
    `stage${done ? " stage-done" : active ? " stage-active" : ""}${
      exists ? "" : " stage-todo"
    }`;
  const times = readTimes(minutes);

  return (
    <section className="study-stages" aria-label="Study">
      <div className="stages-track">
        <div
          className={`stage stage-done${
            pavloviaDone ? " stage-next-reached" : ""
          }`}
        >
          <StageHead name="Spreadsheet">
            <i className="bi bi-check"></i>
          </StageHead>
          <p className="stage-main">{file}</p>
          {/* The study's parameters, together, as the two columns of the
              spreadsheet they come from. EasyEyes's own rough estimate
              follows them in the same style. */}
          <dl className="stage-facts">
            <Fact label="_language" value={language} />
            {phrasesColumnName && (
              <Fact label="_phrasesColumnName" value={phrasesColumnName} />
            )}
            {times.online2Minutes !== null && (
              <Fact label="_online2Minutes" value={times.online2Minutes} />
            )}
            {times.estimate && (
              <Fact
                className="stage-fact-estimate"
                label="Estimated time"
                value={withMinutes(times.estimate)}
              />
            )}
          </dl>
        </div>

        <div
          className={`${stageClass(!!pavlovia, pavloviaDone)}${
            prolificPublished ? " stage-next-reached" : ""
          }`}
        >
          <StageHead name="Pavlovia repository">
            {pavloviaDone ? <i className="bi bi-check"></i> : "2"}
          </StageHead>
          {/* The repository's name is the top entry; then what its status
              means for the scientist and its mode, a row each. */}
          {pavlovia ? (
            <>
              {repoName && <p className="stage-name">{repoName}</p>}
              <Row>{pavloviaText}</Row>
              <Row>{pavloviaMode}</Row>
            </>
          ) : (
            <p className="stage-main">None yet</p>
          )}
        </div>

        <div className={stageClass(!!prolific, prolificDone, prolificActive)}>
          <StageHead name="Prolific study to recruit online">
            {prolificDone ? <i className="bi bi-check"></i> : "3"}
          </StageHead>
          {/* The Prolific study's name is always the top entry, once
              there is a repository: EasyEyes gives the Prolific study that
              name. It is gray, like "None yet", until the study exists. */}
          {pavlovia && prolificName && (
            <p className="stage-name">{prolificName}</p>
          )}
          {/* The count ("3/10 in progress"), once the study has been
              published (a draft has none), then Prolific's word for the
              study's status. A row each. */}
          {prolific ? (
            <>
              {prolificPublished && prolificMode && <Row>{prolificText}</Row>}
              <Row>{prolificMode || prolificText}</Row>
            </>
          ) : (
            <p className="stage-main">None yet</p>
          )}
        </div>
      </div>
    </section>
  );
};

export default StudyStages;

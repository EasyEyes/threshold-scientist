import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

async function accessRequest(endpoint, token, body, signal) {
  const response = await fetch(`/.netlify/functions/${endpoint}`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  });
  if (response.status === 401) return { status: "invalid_token" };
  if (!response.ok) {
    const error = new Error("Prolific access is unavailable");
    error.responseReceived = true;
    throw error;
  }
  return response.json();
}

export async function checkProlificGroupAccess(
  token,
  projectId,
  signal = new AbortController().signal,
) {
  const result = await accessRequest(
    "prolific-access",
    token,
    { projectId },
    signal,
  );
  if (
    !result ||
    ![
      "member",
      "outside",
      "disabled",
      "nonmember",
      "invalid_token",
      "unavailable",
    ].includes(result.status) ||
    (result.projectId !== undefined && result.projectId !== projectId) ||
    (result.status === "nonmember" &&
      (result.projectId !== projectId ||
        typeof result.ownerEmail !== "string" ||
        typeof result.requesterEmail !== "string"))
  ) {
    throw new Error("Prolific access is unavailable");
  }
  return result;
}

function ProlificAccessDialog({ access, token, close, recheck }) {
  const dialog = useRef(null);
  const pending = useRef(null);
  const titleId = useId();
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("idle");

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => {
      pending.current?.abort();
      element.close();
    };
  }, []);

  const dismiss = () => {
    pending.current?.abort();
    close();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (
      pending.current ||
      status === "accepted" ||
      status === "delivery_unconfirmed"
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus("sending");
    try {
      const result = await accessRequest(
        "prolific-access-request",
        token,
        { projectId: access.projectId, note },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.status === "member" || result.status === "invalid_token") {
        recheck();
      } else if (
        result.status === "accepted" ||
        result.status === "delivery_unconfirmed"
      ) {
        setStatus(result.status);
      } else {
        setStatus("delivery_unconfirmed");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(error.responseReceived ? "failed" : "delivery_unconfirmed");
      }
    } finally {
      pending.current = null;
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="prolific-access-dialog"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id={titleId}>Request Prolific project access</h2>
      <p>
        EasyEyes couldn’t enable Prolific study creation because your account
        isn’t a member of the EasyEyes Prolific workspace.
      </p>
      <p className="popup-id-line">_prolific1ProjectID {access.projectId}</p>
      <p>
        Ask the project owner, {access.ownerEmail}, to add your Prolific account
        ({access.requesterEmail}) to the workspace. Once you have access, try
        creating the study again.
      </p>
      <form onSubmit={submit}>
        <label>
          Optional note
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={1000}
            rows={4}
            readOnly={status !== "idle"}
          />
        </label>
        <p aria-live="polite">
          {status === "sending" && "Sending request…"}
          {status === "accepted" &&
            "Request accepted for email delivery. Recheck your access after you join the workspace."}
          {status === "delivery_unconfirmed" &&
            "Email delivery could not be confirmed. Check with the project owner before sending another request."}
          {status === "failed" &&
            "The request could not be confirmed. Try again."}
        </p>
        <div className="prolific-access-dialog-buttons">
          {status !== "accepted" && status !== "delivery_unconfirmed" && (
            <button
              type="submit"
              className="btn-ee btn-ee-primary"
              disabled={status === "sending"}
            >
              Send request
            </button>
          )}
          <button type="button" className="btn-ee" onClick={dismiss}>
            Close
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ProlificAccessAction({
  user,
  repositoryId,
  projectId,
  token,
  studyState,
  readStudyId,
  openStudy,
  children,
}) {
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState(null);
  const [dialogContext, setDialogContext] = useState(null);
  const context = useMemo(
    () => ({ repositoryId, projectId, token, attempt, user }),
    [repositoryId, projectId, token, attempt, user],
  );

  useEffect(() => {
    if (!context.projectId) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const studyId = await readStudyId(context.user, context.repositoryId);
        if (controller.signal.aborted) return;
        const result = studyId
          ? { status: "existing", studyId }
          : await checkProlificGroupAccess(
              context.token,
              context.projectId,
              controller.signal,
            );
        if (!controller.signal.aborted) setLookup({ context, result });
      } catch {
        if (!controller.signal.aborted) {
          setLookup({ context, result: { status: "unavailable" } });
        }
      }
    };
    void check();
    return () => controller.abort();
  }, [context, readStudyId]);

  if (studyState !== "idle" || !projectId) return children;

  const access = lookup?.context === context ? lookup.result : null;
  if (!access) return <span role="status">Checking Prolific access…</span>;
  if (["member", "outside", "disabled"].includes(access.status))
    return children;
  if (access.status === "existing") {
    return (
      <button
        className="button-green button-large-font"
        onClick={() => openStudy(access.studyId)}
      >
        Open Prolific study
      </button>
    );
  }

  const recheck = () => {
    setDialogContext(null);
    setAttempt((previous) => previous + 1);
  };
  const canRequest =
    access.status === "nonmember" &&
    access.projectId === projectId &&
    typeof access.requesterEmail === "string" &&
    typeof access.ownerEmail === "string";

  return (
    <div className="prolific-access-controls">
      {canRequest ? (
        <button
          className="button-green button-large-font"
          onClick={() => setDialogContext(context)}
        >
          Request project access to create Prolific study
        </button>
      ) : (
        <span role="status">
          {access.status === "invalid_token"
            ? "Update your Prolific API token in EasyEyes and recheck access."
            : "EasyEyes couldn’t check Prolific access."}
        </span>
      )}
      <button className="button-grey button-small" onClick={recheck}>
        Recheck Prolific access
      </button>
      {canRequest && dialogContext === context && (
        <ProlificAccessDialog
          access={access}
          token={token}
          close={() => setDialogContext(null)}
          recheck={recheck}
        />
      )}
    </div>
  );
}

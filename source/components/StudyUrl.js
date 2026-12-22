// The study's URL: the whole address, never shortened, as a link that opens
// the study, with a small button that copies it. Styles:
// css/StatusLines.scss.
import React, { useState } from "react";

const StudyUrl = ({ url }) => {
  const [copied, setCopied] = useState(false);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      // The browser refused (no permission): the address is still on screen
      // to select by hand.
    }
  };

  return (
    <span className="study-url">
      <a href={url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
      <button
        type="button"
        className={`study-url-copy${copied ? " study-url-copied" : ""}`}
        onClick={copyUrl}
        aria-label={copied ? "Copied" : "Copy the URL"}
        title={copied ? "Copied" : "Copy the URL"}
      >
        <i
          className={`bi ${copied ? "bi-check2" : "bi-clipboard"}`}
          aria-hidden="true"
        ></i>
      </button>
    </span>
  );
};

export default StudyUrl;

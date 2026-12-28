- Paste clipboard images into terminals on Linux. The Linux webview leaves
  images out of paste events, so Emdeck now reads them through the async
  clipboard API.
- Accept pasted images and files in background sessions. Uploads now use the
  same view identity as terminal input, so the session server no longer rejects
  them with a "does not own terminal input" error.

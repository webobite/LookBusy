# Security policy

## Reporting a vulnerability
Please report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for a vulnerability.

## How LookBusy handles your data
- The Notion integration secret is stored only on the computer where you enter it (`chrome.storage.local`). It is sent only to `https://api.notion.com`.
- Database IDs, the sound setting and the schema version sync with your Chrome profile (`chrome.storage.sync`).
- The extension's content security policy allows scripts only from the extension itself and network requests only to the Notion API.
- The extension has no content scripts and does not read the pages you visit.

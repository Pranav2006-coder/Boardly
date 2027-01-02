/**
 * Responsive Boardly transactional email templates.
 * All dynamic values are HTML-escaped before they are placed in the template.
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '7 days from now';
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function roleLabel(role) {
  return role === 'viewer' ? 'Can view' : 'Can edit';
}

function renderLayout({ preheader, heading, intro, detailsHtml, ctaLabel, ctaUrl, note }) {
  const safePreheader = escapeHtml(preheader);
  const safeHeading = escapeHtml(heading);
  const safeIntro = escapeHtml(intro);
  const safeCtaLabel = escapeHtml(ctaLabel);
  const safeCtaUrl = escapeHtml(ctaUrl);
  const safeNote = escapeHtml(note);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF6F2;font-family:Arial,Helvetica,sans-serif;color:#292323;">
  <span style="display:none;font-size:1px;color:#FAF6F2;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${safePreheader}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FAF6F2;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E8DDD8;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#7F1D3F;padding:24px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="font-size:24px;font-weight:bold;color:#FFFFFF;letter-spacing:-0.3px;">Boardly</td>
                  <td align="right" style="font-size:12px;color:#E8B7C2;">Real-Time Visual Collaboration</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px 8px 28px;">
              <h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.35;color:#292323;">${safeHeading}</h1>
              <p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:#574D4D;">${safeIntro}</p>
              ${detailsHtml}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 28px 28px 28px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#7F1D3F" style="border-radius:10px;">
                    <a href="${safeCtaUrl}" target="_blank" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:10px;">${safeCtaLabel}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#786C6C;word-break:break-all;">
                If the button does not work, open this link:<br />
                <a href="${safeCtaUrl}" target="_blank" style="color:#7F1D3F;">${safeCtaUrl}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 28px;background-color:#FFF8F0;border-top:1px solid #E8DDD8;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#786C6C;">${safeNote}</p>
              <p style="margin:10px 0 0 0;font-size:12px;color:#786C6C;">Boardly &middot; Create. Collaborate. Imagine.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function detailRow(label, value) {
  return `<tr>
    <td style="padding:8px 0;font-size:12px;text-transform:uppercase;letter-spacing:0.6px;color:#786C6C;width:120px;vertical-align:top;">${escapeHtml(label)}</td>
    <td style="padding:8px 0;font-size:14px;color:#292323;font-weight:bold;vertical-align:top;">${escapeHtml(value)}</td>
  </tr>`;
}

export function buildBoardInvitationEmail({
  boardName,
  inviterName,
  inviterEmail,
  role,
  acceptUrl,
  expiresAt,
}) {
  const safeBoard = boardName || 'Untitled Whiteboard';
  const safeInviter = inviterName || 'A Boardly member';
  const subject = `${safeInviter} invited you to "${safeBoard}" on Boardly`;
  const inviterLine = inviterEmail ? `${safeInviter} (${inviterEmail})` : safeInviter;

  const detailsHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FAF6F2;border:1px solid #E8DDD8;border-radius:12px;padding:8px 16px;margin:0 0 8px 0;">
    ${detailRow('Board', safeBoard)}
    ${detailRow('Invited by', inviterLine)}
    ${detailRow('Permission', roleLabel(role))}
    ${detailRow('Expires', formatDate(expiresAt))}
  </table>`;

  const html = renderLayout({
    preheader: `${safeInviter} invited you to collaborate on ${safeBoard} in Boardly.`,
    heading: "You're invited to a Boardly whiteboard",
    intro: `${safeInviter} invited you to join "${safeBoard}" on Boardly. Open the invitation to start collaborating in real time.`,
    detailsHtml,
    ctaLabel: 'Accept Invitation',
    ctaUrl: acceptUrl,
    note: 'This invitation link is private. Do not forward it. If you were not expecting this email, you can ignore it.',
  });

  const text = [
    `${safeInviter} invited you to join "${safeBoard}" on Boardly.`,
    '',
    `Board: ${safeBoard}`,
    `Invited by: ${inviterLine}`,
    `Permission: ${roleLabel(role)}`,
    `Expires: ${formatDate(expiresAt)}`,
    '',
    'Accept the invitation:',
    acceptUrl,
    '',
    'This invitation link is private. Do not forward it.',
  ].join('\n');

  return { subject, html, text };
}

export function buildInvitationAcceptedEmail({
  boardName,
  acceptedByName,
  acceptedByEmail,
  inviterName,
  boardUrl,
}) {
  const safeBoard = boardName || 'Untitled Whiteboard';
  const safeAccepted = acceptedByName || 'A collaborator';
  const safeInviter = inviterName || 'there';
  const acceptedLine = acceptedByEmail ? `${safeAccepted} (${acceptedByEmail})` : safeAccepted;
  const subject = `${safeAccepted} accepted your invitation to "${safeBoard}" on Boardly`;

  const detailsHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FAF6F2;border:1px solid #E8DDD8;border-radius:12px;padding:8px 16px;margin:0 0 8px 0;">
    ${detailRow('Board', safeBoard)}
    ${detailRow('New member', acceptedLine)}
  </table>`;

  const html = renderLayout({
    preheader: `${safeAccepted} joined ${safeBoard}.`,
    heading: `Hi ${safeInviter}, your invitation was accepted`,
    intro: `${safeAccepted} accepted your invitation and now has access to "${safeBoard}".`,
    detailsHtml,
    ctaLabel: 'Open Board',
    ctaUrl: boardUrl,
    note: 'You received this email because you invited this person to a Boardly whiteboard.',
  });

  const text = [
    `Hi ${safeInviter},`,
    '',
    `${safeAccepted} accepted your invitation to "${safeBoard}".`,
    '',
    `Open the board: ${boardUrl}`,
  ].join('\n');

  return { subject, html, text };
}

export default { buildBoardInvitationEmail, buildInvitationAcceptedEmail, escapeHtml };

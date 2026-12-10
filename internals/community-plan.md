# Planetory community and release plan

These are proposals from the December 2026 review of the [site](https://planetory.ogre.se/),
[GitHub](https://github.com/oscar-green/planetory) and [npm package](https://www.npmjs.com/package/planetory).
Each item can ship independently. The recommended first change is a small one
that helps people reach Oscar and credit Planetory.

## 1. Make feedback and attribution easy to find

### Feedback

- [ ] Add a short invitation to the README shared by GitHub and npm, the site
      footer and the end of the troubleshooting guide. Link directly to
      [GitHub Issues](https://github.com/oscar-green/planetory/issues) for bugs
      and feature requests. Give people without a GitHub account an email option.
- [ ] Use a consistent byline on the site and in the README. A candidate is
      “Made by [Oscar Green](https://github.com/oscar-green) at [OGRE Software](https://www.ogre.se/).”
- [ ] Add a small feedback link to the Lab. Keep the main controls focused on
      building, editing and sharing worlds.

Suggested invitation once the contact address is chosen

> Built something with Planetory? I'd love to see it. Send me a link or a screenshot.

**Decision for Oscar** — Should project mail go to `oscar@ogre.se`,
`contact@ogre.se` or a dedicated alias? Issues is already enabled. Email and
Issues are enough to start. Consider GitHub Discussions for questions and
showcases if there's demand. Enable it before linking to it.

### License and credit

- [ ] Link “MIT licensed” in the footer to the [license](../LICENSE). Expand
      the README license section and add a short docs entry that answers
      “Can I use Planetory commercially?” and “How do I give credit?”
- [ ] Explain that commercial use is allowed. When distributing copies or
      substantial portions of the software, include the copyright and permission
      notices. Recommend keeping the complete license in third-party notices.
- [ ] Make visible credit explicitly optional. Offer copyable Markdown and HTML
      in the docs. A credit line alone does not replace the license notices.

Suggested visible credit

> Planets generated with [Planetory](https://planetory.ogre.se/) by Oscar Green.

**Decision for Oscar** — Choose the preferred credit wording and confirm the
intended terms for generated images, videos, terrain data and saved worlds.
Explain output-only use separately from shipping the library in a game or app.
Keep the existing copyright notice intact.

**Check** — Starting on the homepage, in the Lab or in the README, can a
visitor find a feedback route without searching for a profile? Can a developer
tell what to include with a shipped app and copy a credit line? Check the
mobile footer, docs links and the README and LICENSE in the packed npm archive.
The npm listing will pick up README changes with the next package release.

## 2. Keep links and releases useful over time

- [ ] **Stable gallery images.** The README points to four build-generated
      filenames. Publish stable URLs for the islands, desert, alien and rings
      images from `lab/landing/`. Keep one source for each picture. Deploy and
      check the URLs before updating the README. Verify they survive a rebuild
      after an image changes and still render on GitHub and npm.
- [ ] **Release notes.** Start with a short GitHub Release for the next npm
      version. Cover user-visible changes, compatibility and migration steps.
      Link to releases from the README. Consider a separate changelog only if
      it can reuse the same notes. Check that the tag and npm version agree.

## 3. Pick follow-ups as demand grows

| Idea | First useful change |
| --- | --- |
| Reproducible bug reports | Add a GitHub issue form for the world link or JSON, expected and actual results, browser, GPU, and Planetory and three.js versions. Let Lab users preview the report and choose whether to include their share URL before submitting. |
| Performance guidance | Extend the quality guide with measured time to first frame, steady frame rate and memory use where measurable. Record the device, browser, viewport, seed and quality so comparisons are repeatable. |
| Project status | Try a single row of npm version, CI and MIT badges. Keep it only if the existing README links and gallery stay easy to scan on mobile. |
| Made with Planetory | Invite submissions by email first. Add a gallery once there are projects to feature and permission to show them. |
| Private security reports | Choose a monitored private channel and document it in `SECURITY.md`. Verify that a visitor can reach it without filing a public issue. |
| Sponsorship | Add a GitHub Sponsors link if Oscar decides to accept support. |

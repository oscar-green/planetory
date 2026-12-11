# Planetory community and release plan

From the December 2026 review of the [site](https://planetory.ogre.se/),
[GitHub](https://github.com/oscar-green/planetory) and [npm package](https://www.npmjs.com/package/planetory).

## Decided

- **Byline.** OGRE Software everywhere: the README, the site, the license, the package author and the credit line.
- **Contact.** [GitHub Issues](https://github.com/oscar-green/planetory/issues) for bugs and ideas, `contact@ogre.se` for everything else. No GitHub Discussions until there is demand.
- **What people make is theirs.** Pictures, videos, terrain data and saved worlds need no credit and no license notice. The MIT notice travels with the code only.
- **Credit line.** “Planets made with [Planetory](https://planetory.ogre.se/) by OGRE Software.” Optional.

## Done

- [x] Feedback invitation and byline in the README, the site footer and the end of the troubleshooting guide.
- [x] [License and credit](../docs/license.md) page, with copyable credit in Markdown and HTML. The footer's “MIT licensed” links to it.
- [x] **Report a problem** in the lab's Share menu. It opens the GitHub issue form with the world's link, the versions, the browser and the graphics card filled in. Nothing is sent before the visitor submits the form.
- [x] Issue forms for problems and ideas.
- [x] README pictures at addresses that do not change with a build: the files in `lab/landing/`, on GitHub. A test keeps them there.
- [x] A moving picture at the top of the README, redrawn by `node scripts/readmeLoop.mjs`.
- [x] [CHANGELOG.md](../CHANGELOG.md). A pushed version tag becomes a GitHub release with its section as the notes. A test fails while the package version has no section.
- [x] A [starter](../starter/README.md) project, linked from the README as a StackBlitz link and a `degit` command.
- [x] React Three Fiber in the [scene guide](../docs/scene.md#react-three-fiber).
- [x] What 0.x means, in the README.

## Open

| Idea | First useful change |
| --- | --- |
| Launch | Show HN, the three.js forum and Discord, r/threejs. Publish the site and an npm release first, so the README on npm has the new sections. |
| Visitor numbers | Pick a privacy-friendly counter, or read the server's own logs. Without one there is no telling whether a launch worked. |
| Performance guidance | Extend the quality guide with measured time to first frame, steady frame rate and memory use. Record the device, browser, viewport, seed and quality so comparisons are repeatable. |
| Made with Planetory | Invite submissions by email first. Add a gallery once there are projects to feature and permission to show them. |
| Project status | Try a single row of npm version, CI and MIT badges. Keep it only if the README stays easy to scan on mobile. |
| Private security reports | Choose a monitored private channel and document it in `SECURITY.md`. |
| Sponsorship | Add a GitHub Sponsors link if OGRE decides to accept support. |

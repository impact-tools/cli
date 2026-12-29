# Changelog

## [0.18.1](https://github.com/impact-tools/cli/compare/v0.18.0...v0.18.1) (2026-12-29)


### Bug Fixes

* **cli:** align key responses with the backward-compatible public contract ([2189980](https://github.com/impact-tools/cli/commit/21899803ac6b3e51def463c7f31c5cb4093d48bc))
* **cli:** configure X Search without exposing the web search MCP tool ([85eda59](https://github.com/impact-tools/cli/commit/85eda5978fbcb6ff6eec7dc2842d95e246ce811b))
* **cli:** read key info without the retired client flag and track server ingress routes ([8c7ccd2](https://github.com/impact-tools/cli/commit/8c7ccd2c5473e633501aec3d335b29af2cb20fe3))

## [0.18.0](https://github.com/impact-tools/cli/compare/v0.17.0...v0.18.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **cli:** drop Cursor support with the move to Grok Build
* **cli:** retire Antigravity and simplify MCP setup

### Features

* **cli:** drop Cursor support with the move to Grok Build ([4adbe46](https://github.com/impact-tools/cli/commit/4adbe4652733a8bd8cf1f54378e3b434269e978b))


### Code Refactoring

* **cli:** retire Antigravity and simplify MCP setup ([8f33699](https://github.com/impact-tools/cli/commit/8f33699305e1fc10399f8ae2aa8ac52dd0913464))

## [0.17.0](https://github.com/impact-tools/cli/compare/v0.16.2...v0.17.0) (2026-12-26)


### Features

* **cli:** copy neatTokenPrice into the public pricing contract ([f53c203](https://github.com/impact-tools/cli/commit/f53c20368c0468b23c4d72a06a795fed70df1d2f))
* **cli:** read long-context pricing in the model catalog ([4eed61d](https://github.com/impact-tools/cli/commit/4eed61d78a1daf26fd8b78bb396cb0961f4c5757))
* **cli:** retire the Impact Code daemon command and downloader ([eb80da8](https://github.com/impact-tools/cli/commit/eb80da886d5d9fe748064ff418865d5fba307df7))

## [0.16.2](https://github.com/impact-tools/cli/compare/v0.16.1...v0.16.2) (2026-12-10)


### Bug Fixes

* **cli:** impact daemon installs impactd 0.7.0 ([6e5a287](https://github.com/impact-tools/cli/commit/6e5a28720fb64b2ca04a128c93b0bb03912cf328))

## [0.16.1](https://github.com/impact-tools/cli/compare/v0.16.0...v0.16.1) (2026-12-09)


### Bug Fixes

* **cli:** impact daemon installs impactd 0.6.1 ([5cfdb36](https://github.com/impact-tools/cli/commit/5cfdb36e509770f13b1b55ee888646ac2c45c040))

## [0.16.0](https://github.com/impact-tools/cli/compare/v0.15.0...v0.16.0) (2026-12-09)


### Features

* **cli:** impact daemon installs impactd 0.6.0 ([7fe5d0e](https://github.com/impact-tools/cli/commit/7fe5d0e4dbc5807e4bef83a8d3c2c0a9bcb7ea6b))

## [0.15.0](https://github.com/impact-tools/cli/compare/v0.14.0...v0.15.0) (2026-12-08)


### Features

* **cli:** impact daemon installs impactd 0.5.0 ([321181f](https://github.com/impact-tools/cli/commit/321181f984afdfc16c42a320458dad3e2a44b99b))

## [0.14.0](https://github.com/impact-tools/cli/compare/v0.13.0...v0.14.0) (2026-12-08)


### Features

* **cli:** impact daemon installs impactd 0.4.0 ([467628f](https://github.com/impact-tools/cli/commit/467628fe1ff50653f481916a06ec0734513383bf))

## [0.13.0](https://github.com/impact-tools/cli/compare/v0.12.0...v0.13.0) (2026-12-08)


### Features

* **cli:** impact daemon installs impactd 0.3.0 ([9733441](https://github.com/impact-tools/cli/commit/973344159bd1c29bcd4ff57610ed93d575614976))

## [0.12.0](https://github.com/impact-tools/cli/compare/v0.11.0...v0.12.0) (2026-12-08)


### Features

* **cli:** impact daemon installs impactd 0.2.0 ([d9d0eb8](https://github.com/impact-tools/cli/commit/d9d0eb8067f979fae5107ec17da652e08f9bc382))

## [0.11.0](https://github.com/impact-tools/cli/compare/v0.10.0...v0.11.0) (2026-12-08)


### Features

* **cli:** impact daemon installs impactd 0.1.0 ([92603b3](https://github.com/impact-tools/cli/commit/92603b35fed0e003c6fbd4c5075ef06118aac701))

## [0.10.0](https://github.com/impact-tools/cli/compare/v0.9.2...v0.10.0) (2026-12-08)


### Features

* **cli:** impact daemon installs, verifies and runs impactd ([66b107d](https://github.com/impact-tools/cli/commit/66b107d83e5a5843d5b478e7ab167e0f9caaa8d4))

## [0.9.2](https://github.com/impact-tools/cli/compare/v0.9.1...v0.9.2) (2026-12-07)


### Bug Fixes

* **cli:** Cursor's commit messages prefer Gemini 3.5 Flash-Lite after Claude Haiku ([1f5d555](https://github.com/impact-tools/cli/commit/1f5d5553ad6513763c5bc4fd221239754e9ebb83))

## [0.9.1](https://github.com/impact-tools/cli/compare/v0.9.0...v0.9.1) (2026-12-07)


### Bug Fixes

* **cursor:** agent turns fail on Cursor 3.30+ (BidiAppend missing from the workbench bundle); find Cursor on Windows ([0364bcd](https://github.com/impact-tools/cli/commit/0364bcdf5df10027d35fd8edd556601713d86f8b))
* **cursor:** declare BidiAppend when the workbench bundle leaves it out ([fbf1937](https://github.com/impact-tools/cli/commit/fbf1937fd7b095eb09feeb96a9e073df28c14fe0))
* **cursor:** find Cursor where its Windows setups install it ([655395e](https://github.com/impact-tools/cli/commit/655395e49d9ebe1428c9d3d1b1969d9a8fca3e42))

## [0.9.0](https://github.com/impact-tools/cli/compare/v0.8.1...v0.9.0) (2026-11-30)


### Features

* **setup:** add ZCode to the setup tools ([6f13b7e](https://github.com/impact-tools/cli/commit/6f13b7e523db8782d94d330fca990488f424869c))

## [0.8.1](https://github.com/impact-tools/cli/compare/v0.8.0...v0.8.1) (2026-11-13)


### Bug Fixes

* **cli:** run npm .cmd shims on Windows without spawn EINVAL ([b95ed57](https://github.com/impact-tools/cli/commit/b95ed57203b47086812ba028e748dfcbc671512b))

## [0.8.0](https://github.com/impact-tools/cli/compare/v0.7.0...v0.8.0) (2026-11-08)

### Features

- **mcp:** Search and Creative Studio servers in `impact mcp`; effect 4.1.2 ([0cdfcec](https://github.com/impact-tools/cli/commit/0cdfcec496e3aed387795a5b8ff3e89ec0a6c7b3))

## [0.7.0](https://github.com/impact-tools/cli/compare/v0.6.0...v0.7.0) (2026-11-07)

### Features

- **claude:** send Claude Code's request hints; take preset ids ([f96f910](https://github.com/impact-tools/cli/commit/f96f910fbfd6d0a3499526f80acc2ee44e8d6a20))
- **logs:** know the image, video, embedding and Gemini endpoints ([a7666ab](https://github.com/impact-tools/cli/commit/a7666ab96f2149cbabc588666f7f1cb63ef83875))
- **mcp:** X Search and Deep Research in `impact mcp` ([7b593ac](https://github.com/impact-tools/cli/commit/7b593ac0f422c433cce9c2202e714f4d809052be))
- **proxy:** forward the image, video, embedding and Gemini APIs ([5153a85](https://github.com/impact-tools/cli/commit/5153a85a7b98687328904cd2f31dac84870e0dbc))

## [0.6.0](https://github.com/impact-tools/cli/compare/v0.5.0...v0.6.0) (2026-11-03)

### Features

- **status:** show the plan credits left in impact status and the status line ([bc786ae](https://github.com/impact-tools/cli/commit/bc786ae18776233dff3bb9dc6b127663288a0f07))

## [0.5.0](https://github.com/impact-tools/cli/compare/v0.4.0...v0.5.0) (2026-10-30)

### Features

- **cursor:** write commit messages on a cheap model ([8483efc](https://github.com/impact-tools/cli/commit/8483efc93bb6181b526f02fb98da8dd084ce98d7))

## [0.4.0](https://github.com/impact-tools/cli/compare/v0.3.2...v0.4.0) (2026-10-29)

### Features

- **mcp:** integrate MCP server management into CLI commands and client configurations ([fa1d6f9](https://github.com/impact-tools/cli/commit/fa1d6f91f0784123121e7b71662405b7033ca1e5))

## [0.3.2](https://github.com/impact-tools/cli/compare/v0.3.1...v0.3.2) (2026-10-27)

### Bug Fixes

- **cursor:** parse October 2026 bundle descriptors ([9e1c081](https://github.com/impact-tools/cli/commit/9e1c08138bd9cddc0ff7668c7a37cae1b6885c44))
- **cursor:** parse October 2026 bundle descriptors ([e3a6151](https://github.com/impact-tools/cli/commit/e3a6151bdef536e62d3addccbe4a7b32fd4b3aa9))

## [0.3.1](https://github.com/impact-tools/cli/compare/v0.3.0...v0.3.1) (2026-10-23)

### Bug Fixes

- **claude:** size the context for models picked after launch ([bcbda9d](https://github.com/impact-tools/cli/commit/bcbda9da99d82335bf1a88f26b921a7eb3b52040))

## [0.3.0](https://github.com/impact-tools/cli/compare/v0.2.4...v0.3.0) (2026-10-20)

### Features

- replace Catalog with ModelVocabulary for model definitions; update README and related files to reflect changes in model handling and aliases ([a109413](https://github.com/impact-tools/cli/commit/a109413008555476875ae3eaf05ab7686f23d7c8))

## [0.2.4](https://github.com/impact-tools/cli/compare/v0.2.3...v0.2.4) (2026-10-20)

### Bug Fixes

- **cli:** enhance 'doctor' command to display config folder and improve connection error handling; update README and schemas with new model details ([ecd097a](https://github.com/impact-tools/cli/commit/ecd097a517bbe9cbf348359d37e9e759ee4382c6))

## [0.2.3](https://github.com/impact-tools/cli/compare/v0.2.2...v0.2.3) (2026-10-18)

### Bug Fixes

- **cli:** move logins saved on api.impactllm.com to api.impact-relay.com ([41d2cf3](https://github.com/impact-tools/cli/commit/41d2cf323da67986d73f45c41504e30fcda6a893))

## [0.2.2](https://github.com/impact-tools/cli/compare/v0.2.1...v0.2.2) (2026-10-18)

### Bug Fixes

- **release:** publish npm with GitHub releases ([9ab306c](https://github.com/impact-tools/cli/commit/9ab306c893d0cfbe500e990010b1267f6ffef820))

## [0.2.1](https://github.com/impact-tools/cli/compare/v0.2.1...v0.2.1) (2026-10-17)

### Features

- **cli:** add Cursor proxy and update checks ([66ead6d](https://github.com/impact-tools/cli/commit/66ead6d8643ac2baffb83048a565f4ea9511700c))
- **cli:** add Cursor proxy and update checks ([023bbaa](https://github.com/impact-tools/cli/commit/023bbaaad3230961feac36c3145ca510c7a7163f))
- **db:** per-user traffic rollups, ledger publication filter and downtime minutes ([33bc472](https://github.com/impact-tools/cli/commit/33bc47280db54485aa839d158e0928b209e915de))
- initialize Impact CLI repository ([1877489](https://github.com/impact-tools/cli/commit/18774892a5cf997c738cd98e26deb878de17af0e))

### Bug Fixes

- **auth:** scope device-code sessions and block persistent access from impersonation ([9c8e818](https://github.com/impact-tools/cli/commit/9c8e8188d26783bda34763bc3e179a5f9cb63ff0))
- **cli:** keep proxy secrets out of argv and forward every Codex route ([6436c26](https://github.com/impact-tools/cli/commit/6436c2698436bdd6eb8ed524810c2a05fdf83974))
- **cli:** pin Effect platform dependency ([e0662d1](https://github.com/impact-tools/cli/commit/e0662d10aa9b7a22a165f232160d42ce1a99586f))
- **cli:** refresh managed Cursor auth state once ([4cab4ef](https://github.com/impact-tools/cli/commit/4cab4efa336ff6f252c036d62283acb86fd35daf))
- **cli:** reuse Cursor Desktop auth state ([98ac833](https://github.com/impact-tools/cli/commit/98ac833b3ea4726b558326c499aef7c15f7da76a))
- **cursor:** launch Desktop with the existing user profile ([f699184](https://github.com/impact-tools/cli/commit/f699184984cc2f298bef86f10bbc0c529157373f))
- **release:** recover GitHub 0.2.1 release ([e27cb73](https://github.com/impact-tools/cli/commit/e27cb73963e9a3d369849c0156ded60ccc791abb))
- **schemas:** sync the sidecar price docs with the monorepo schemas ([b8ec3d4](https://github.com/impact-tools/cli/commit/b8ec3d42ab7092b003ecc208737ea45f5fe2be6a))
- **tests:** update proxy routes test to check for server and gateway sources ([9205c3d](https://github.com/impact-tools/cli/commit/9205c3d18cb60b91e221a3aa9e7120a2b7c70e4c))
- update API base URLs in configuration and documentation ([ee6af52](https://github.com/impact-tools/cli/commit/ee6af52b82604f7013b12171f916fe86dd19879d))

### Miscellaneous Chores

- release 0.1.1 ([ed49ee6](https://github.com/impact-tools/cli/commit/ed49ee6eab0c48e1c011441f338748589a1c239c))

## [0.2.1](https://github.com/impact-tools/cli/compare/v0.1.1...v0.2.1) (2026-10-17)

### Features

- **cli:** add shared Cursor, Codex and Antigravity proxy integrations ([97c8b55](https://github.com/impact-tools/cli/commit/97c8b55))

## [0.1.1](https://github.com/impact-tools/cli/compare/v0.2.0...v0.1.1) (2026-10-17)

### Features

- **cli:** add Cursor proxy and update checks ([66ead6d](https://github.com/impact-tools/cli/commit/66ead6d8643ac2baffb83048a565f4ea9511700c))
- **cli:** add Cursor proxy and update checks ([023bbaa](https://github.com/impact-tools/cli/commit/023bbaaad3230961feac36c3145ca510c7a7163f))
- **db:** per-user traffic rollups, ledger publication filter and downtime minutes ([33bc472](https://github.com/impact-tools/cli/commit/33bc47280db54485aa839d158e0928b209e915de))
- initialize Impact CLI repository ([1877489](https://github.com/impact-tools/cli/commit/18774892a5cf997c738cd98e26deb878de17af0e))

### Bug Fixes

- **auth:** scope device-code sessions and block persistent access from impersonation ([9c8e818](https://github.com/impact-tools/cli/commit/9c8e8188d26783bda34763bc3e179a5f9cb63ff0))
- **cli:** keep proxy secrets out of argv and forward every Codex route ([6436c26](https://github.com/impact-tools/cli/commit/6436c2698436bdd6eb8ed524810c2a05fdf83974))
- **cli:** refresh managed Cursor auth state once ([4cab4ef](https://github.com/impact-tools/cli/commit/4cab4efa336ff6f252c036d62283acb86fd35daf))
- **cli:** reuse Cursor Desktop auth state ([98ac833](https://github.com/impact-tools/cli/commit/98ac833b3ea4726b558326c499aef7c15f7da76a))
- **cursor:** launch Desktop with the existing user profile ([f699184](https://github.com/impact-tools/cli/commit/f699184984cc2f298bef86f10bbc0c529157373f))
- **schemas:** sync the sidecar price docs with the monorepo schemas ([b8ec3d4](https://github.com/impact-tools/cli/commit/b8ec3d42ab7092b003ecc208737ea45f5fe2be6a))
- **tests:** update proxy routes test to check for server and gateway sources ([9205c3d](https://github.com/impact-tools/cli/commit/9205c3d18cb60b91e221a3aa9e7120a2b7c70e4c))
- update API base URLs in configuration and documentation ([ee6af52](https://github.com/impact-tools/cli/commit/ee6af52b82604f7013b12171f916fe86dd19879d))

### Miscellaneous Chores

- release 0.1.1 ([ed49ee6](https://github.com/impact-tools/cli/commit/ed49ee6eab0c48e1c011441f338748589a1c239c))

## [0.2.0](https://github.com/impact-relay/cli/compare/v0.1.1...v0.2.0) (2026-10-08)

### Features

- **cli:** add Cursor proxy and update checks ([66ead6d](https://github.com/impact-relay/cli/commit/66ead6d8643ac2baffb83048a565f4ea9511700c))
- **cli:** add Cursor proxy and update checks ([023bbaa](https://github.com/impact-relay/cli/commit/023bbaaad3230961feac36c3145ca510c7a7163f))

## [0.1.1](https://github.com/impact-relay/cli/compare/v0.1.0...v0.1.1) (2026-10-08)

### Miscellaneous Chores

- release 0.1.1 ([ed49ee6](https://github.com/impact-relay/cli/commit/ed49ee6eab0c48e1c011441f338748589a1c239c))

## 0.1.0 (2026-10-08)

### Features

- initialize Impact CLI repository ([1877489](https://github.com/impact-relay/cli/commit/18774892a5cf997c738cd98e26deb878de17af0e))

# HANSER 工程笔记附录二　分支、合并与旧工作树

[返回工程笔记](HANSER-工程笔记.md)　[逐提交索引](HANSER-Git历史索引.md)

**名称说明**　项目现名为 HANSER。为便于在 Git 中检索，表内的作者、分支、配置标识和提交标题保留记录时的名称。

采样于 2026 年 12 月 26 日。此表用来找回当时在哪条线上做过试验。**主线**表示相应提交在远端 main 的祖先图中，合并操作可能只选择了部分实现。**未入主线**只描述提交对象的可达性，不能据此推断 PR 一定未处理。名称和提交号来自 Git，历史清理前的名称来自版本化归档表。点击联网链接需要相应仓库访问权限。

## 核心基线

|引用|提交|说明|
|---|---|---|
|根提交|[a6f0a8cf](https://github.com/Peanora/HANSER/commit/a6f0a8cf02c7ab89ea93a2520eebcc0ca8c60cb3)|两个本地副本共享同一起点|
|早期副本 teamwork2|[a23ac94b](https://github.com/Peanora/HANSER/commit/a23ac94b3d97aad485503fd1ea6553a85ad0c379)|6 个提交均已在主线历史中|
|标签 v0.3.0|[5bb2ac36](https://github.com/Peanora/HANSER/commit/5bb2ac368f2c593d571918e771f015f9f495f401)|解引用后的提交|
|本地 main|[349f6eda](https://github.com/Peanora/HANSER/commit/349f6edaffd213c45e79992d664e3feec3e015c2)|本机 main 分支指针|
|本次打开的工作树|[ffa96296](https://github.com/Peanora/HANSER/commit/ffa96296fd9cfa0984664ea7bbb87da04a57f895)|feat/slim-pre-coding-pipeline，已在远端主线历史中|
|采样时的远端 main|[5cb01554](https://github.com/Peanora/HANSER/commit/5cb0155459388caa5f18438083c6e927d30a05ef)|正文的主线截止点|
|本地压力测试线|`7562de64`|feat/stress-test-p1-p9，未计入上述主线|

## 分支对应关系

同名分支并排显示。共 54 个本地主仓库分支、87 个远端分支。空位表示本次快照没有该名称。分类对应各自的分支头。

|分支|本地头|归属|远端头|归属|
|---|---|---|---|---|
|`QI-LGTM`|—|—|[147d50d9](https://github.com/Peanora/HANSER/commit/147d50d995283825cdefea6ab35547965cbee1d3)|主线|
|`codex/acceptance-integration`|[40772047](https://github.com/Peanora/HANSER/commit/407720474517326894b6cd240a5781092b109d8a)|主线|—|—|
|`codex/agent-context-control`|[40772047](https://github.com/Peanora/HANSER/commit/407720474517326894b6cd240a5781092b109d8a)|主线|—|—|
|`codex/agent-core`|[df1e9727](https://github.com/Peanora/HANSER/commit/df1e9727878aef86f3697a39c21eeacd979ce3f3)|主线|—|—|
|`codex/agent-workflow-fusion`|[b127b00c](https://github.com/Peanora/HANSER/commit/b127b00cb1ce5957c6318cfc09f599affa8988a0)|主线|—|—|
|`codex/agent-workflow-stages`|[dd898a59](https://github.com/Peanora/HANSER/commit/dd898a598fa2078e2e56406e44b637da687116b3)|主线|—|—|
|`codex/automatic-login-checklist`|—|—|[2a9d7913](https://github.com/Peanora/HANSER/commit/2a9d7913bdbec5a5186d188298bb35a638487253)|主线|
|`codex/chat-first`|[ef15977c](https://github.com/Peanora/HANSER/commit/ef15977cc799d219a12d6251b484445293510067)|主线|—|—|
|`codex/code-review`|—|—|[db843d12](https://github.com/Peanora/HANSER/commit/db843d120457f573d387a2d695511daa0b6a241c)|主线|
|`codex/coding-only`|[ce2baf07](https://github.com/Peanora/HANSER/commit/ce2baf075880939c9ff8107e5d3db746ef92ab61)|主线|—|—|
|`codex/e-live-usage`|—|—|[2bd78817](https://github.com/Peanora/HANSER/commit/2bd78817983184dab02c93ed56a69480ef20dd52)|主线|
|`codex/e8-core-unit-tests`|—|—|[856bf255](https://github.com/Peanora/HANSER/commit/856bf25520e2b62cec3f139a544e80b19f1e3cc1)|主线|
|`codex/incremental-acceptance`|[31080c61](https://github.com/Peanora/HANSER/commit/31080c61d9c222687b485676d045bfa330647b71)|主线|—|—|
|`codex/integrate-1222`|[7ed2e0c6](https://github.com/Peanora/HANSER/commit/7ed2e0c6dbd9a93793ae87bdebb1aa29e6c19df2)|主线|—|—|
|`codex/main-studio`|[8dc5d542](https://github.com/Peanora/HANSER/commit/8dc5d542a24d88e258f52ce9251a3eeca6662d8a)|主线|—|—|
|`codex/owned-acceptance`|[5923609b](https://github.com/Peanora/HANSER/commit/5923609bc2d4c85ce19d4c72eb3ca6c2a4d1895a)|主线|—|—|
|`codex/planned-candidate-rework`|—|—|[b2526f2b](https://github.com/Peanora/HANSER/commit/b2526f2b0e143cdffe6cca45250f90e8af366767)|主线|
|`codex/planned-delivery`|—|—|[bbe64ff1](https://github.com/Peanora/HANSER/commit/bbe64ff136b64afeba4f679cd6066d02b1b2933d)|主线|
|`codex/platform-completion`|—|—|[eb78c551](https://github.com/Peanora/HANSER/commit/eb78c551fd85da096ac2b3c5201d488e2a664deb)|主线|
|`codex/reliable-increments`|[ec116f50](https://github.com/Peanora/HANSER/commit/ec116f5089f103a161bebc03797ce44d8719e0d4)|主线|—|—|
|`codex/reliable-workflow-studio`|[f34ba903](https://github.com/Peanora/HANSER/commit/f34ba903afe691f82ba0b5a46a19564d889ef6f5)|主线|—|—|
|`codex/requirements-frontend`|—|—|[8b25b696](https://github.com/Peanora/HANSER/commit/8b25b696b1e22e9567896b063a9a57a861dd20fa)|主线|
|`codex/se-evidence-integrity`|[0fe787b9](https://github.com/Peanora/HANSER/commit/0fe787b95294bb3783397ab4c00a0b696406e5e8)|主线|[0fe787b9](https://github.com/Peanora/HANSER/commit/0fe787b95294bb3783397ab4c00a0b696406e5e8)|主线|
|`codex/slice-lifecycle`|[ef7bc0da](https://github.com/Peanora/HANSER/commit/ef7bc0dab9d758558af2587a4ebddecf6b053bdb)|主线|—|—|
|`codex/spec-runtime-parity`|[fc344a69](https://github.com/Peanora/HANSER/commit/fc344a6929c2403be2a0b93591a8930987b3f150)|主线|[fc344a69](https://github.com/Peanora/HANSER/commit/fc344a6929c2403be2a0b93591a8930987b3f150)|主线|
|`codex/stage-coordination`|[87086ff2](https://github.com/Peanora/HANSER/commit/87086ff2b0f0f12b0eaf35e7e6f81733572ef83f)|主线|—|—|
|`codex/stage1-workflow-evidence`|[c30656d3](https://github.com/Peanora/HANSER/commit/c30656d392b6925e70c8117e78cabc3940564f5b)|主线|—|—|
|`codex/taskflow-desktop`|[bd754ba3](https://github.com/Peanora/HANSER/commit/bd754ba312baff612ea8ebe373a3c42d308b8760)|主线|—|—|
|`codex/taskflow-main-1215`|[a67e77ff](https://github.com/Peanora/HANSER/commit/a67e77ff4b1eb89490a5f458b93c379b916a05b5)|主线|—|—|
|`codex/unified-agent`|[6c560255](https://github.com/Peanora/HANSER/commit/6c560255bff94113cfb3edcb7f79050d899cdb92)|主线|—|—|
|`codex/verification-planning-integration`|—|—|[fd48003e](https://github.com/Peanora/HANSER/commit/fd48003e82c08f1219f3607c4d96606f67b03f10)|主线|
|`codex/webtestbench`|[b8b1b669](https://github.com/Peanora/HANSER/commit/b8b1b6694870b8211fb0fc699464700067619eea)|主线|—|—|
|`codex/workflow-test-rework`|[b7544842](https://github.com/Peanora/HANSER/commit/b75448423f00ea8498e76b6772613163b0412e24)|主线|—|—|
|`codex/workspace-agents`|[2558395a](https://github.com/Peanora/HANSER/commit/2558395a517426ab96fbd4e120f0235a80101068)|主线|—|—|
|`codex/workspace-ui`|—|—|[62200b9a](https://github.com/Peanora/HANSER/commit/62200b9a93d03a2f4f1ab20fb6219cc722010348)|主线|
|`docs/D-closeout-status`|—|—|[221f9acb](https://github.com/Peanora/HANSER/commit/221f9acbb5994ef5105d94c4cb90bdb3dc716e9a)|主线|
|`docs/D-wbs-schedule-risk`|—|—|[5912e596](https://github.com/Peanora/HANSER/commit/5912e59601681ef5ea378051ea7842774467e103)|主线|
|`docs/E-integration-test-plan`|—|—|[6a52b70f](https://github.com/Peanora/HANSER/commit/6a52b70fc1409ec65742f227e3d89978f4b45e99)|主线|
|`docs/a-final-integration-report`|[011eea6c](https://github.com/Peanora/HANSER/commit/011eea6c5831b52585091fee09ccf17700f502ea)|主线|[011eea6c](https://github.com/Peanora/HANSER/commit/011eea6c5831b52585091fee09ccf17700f502ea)|主线|
|`docs/a-integration-plan`|—|—|[8beb66cc](https://github.com/Peanora/HANSER/commit/8beb66cc7e794a29f631d24bc695ad6e53ca01bd)|主线|
|`docs/a-integration-test-report`|[c5079340](https://github.com/Peanora/HANSER/commit/c5079340c58b328b5da7ce3927b690c26c70264e)|主线|[5f744c59](https://github.com/Peanora/HANSER/commit/5f744c59f23cf527d085872bfedaec470141fb51)|主线|
|`docs/architecture-and-readme`|—|—|[b47a86a6](https://github.com/Peanora/HANSER/commit/b47a86a6eae95ded060d8f628d879f49e07d4cf7)|主线|
|`docs/csv-stats-delivery-case`|—|—|[631b06a9](https://github.com/Peanora/HANSER/commit/631b06a96dd84ec0d00c68b888d2feed7ce449d9)|主线|
|`docs/p5-reconciliation-delivery-case`|—|—|[af4cc1cc](https://github.com/Peanora/HANSER/commit/af4cc1cccf350d840e88b141b464a839438acc1d)|远端|
|`docs/p6-gantt-delivery-case`|—|—|[e61b9955](https://github.com/Peanora/HANSER/commit/e61b99556dc83743ef0cf9a965eaec34a9f39028)|远端|
|`docs/p7-p8-delivery-case`|—|—|[f2a8b07c](https://github.com/Peanora/HANSER/commit/f2a8b07c98761e1f7cdb442e4f7b74714486ad14)|远端|
|`docs/pathfinder-sdk-delivery-case`|—|—|[0f47f6ee](https://github.com/Peanora/HANSER/commit/0f47f6ee6e83323be6b7b1a9b88a3edfca6f2167)|远端|
|`feat/B-review-evidence`|—|—|[c2981ace](https://github.com/Peanora/HANSER/commit/c2981acebd3af382342e7ef460dc2abfe9e853f0)|主线|
|`feat/B-review-process`|—|—|[947a744d](https://github.com/Peanora/HANSER/commit/947a744d30bafddd24c94e4a455796ec0cb9b76a)|主线|
|`feat/D-integration-risk-snapshots`|—|—|[d889934e](https://github.com/Peanora/HANSER/commit/d889934e9c0a87835fea9fc0949514e82f1f65fa)|主线|
|`feat/D1-estimate-metrics`|—|—|[49832c03](https://github.com/Peanora/HANSER/commit/49832c03f84ebde61edd7516d37018d7f09ee325)|主线|
|`feat/D2-wideband-delphi`|—|—|[fc30bd5e](https://github.com/Peanora/HANSER/commit/fc30bd5e3e16cf042b74fdb8bea05f22564130fe)|主线|
|`feat/D3-requirement-driven-wbs`|—|—|[9087055c](https://github.com/Peanora/HANSER/commit/9087055c162032f4a4a44d92b1d18b35e88fea54)|主线|
|`feat/D4a-estimate-deviation`|—|—|[783202fc](https://github.com/Peanora/HANSER/commit/783202fcc39de8d67fbcf6bdf711328bacd31f1c)|主线|
|`feat/D5-risk-register`|—|—|[0aa45aa7](https://github.com/Peanora/HANSER/commit/0aa45aa786aa6a3aa6f7733da11230f9f917d582)|主线|
|`feat/E-psp-estimate-deviation`|—|—|[1fcb203b](https://github.com/Peanora/HANSER/commit/1fcb203ba33a1647a77799d2ed9c39b0c1298a78)|主线|
|`feat/E1-no-fallbacks-exit-pip`|—|—|[508bfcd2](https://github.com/Peanora/HANSER/commit/508bfcd27aef2f9935df6c165af4206a3386703a)|主线|
|`feat/E2-req-mapping-pairwise`|—|—|[0c406dc1](https://github.com/Peanora/HANSER/commit/0c406dc16e8091019589e0e3525649adb6961821)|主线|
|`feat/E3-defect-amplification-error-defect`|—|—|[36a204cd](https://github.com/Peanora/HANSER/commit/36a204cd2622e194b1d563b71fc57b2b594fdcbb)|主线|
|`feat/F-assets`|—|—|[2e75fe07](https://github.com/Peanora/HANSER/commit/2e75fe071d70126b3c8deebadd33fbf818636e80)|主线|
|`feat/F-contributions`|—|—|[2bf23364](https://github.com/Peanora/HANSER/commit/2bf23364a5cbbccf096380134e318d4335cac4a6)|主线|
|`feat/F-docs`|—|—|[414281c0](https://github.com/Peanora/HANSER/commit/414281c0b6d84985cc4cfe8fb7ab3bf367d7ca85)|主线|
|`feat/F-lint-evidence`|—|—|[a3861e7c](https://github.com/Peanora/HANSER/commit/a3861e7cd6da6b4e34ea8f9b1e1e84b0cca2765c)|主线|
|`feat/F-lint-proof`|—|—|[9807e6b7](https://github.com/Peanora/HANSER/commit/9807e6b7006186785c44935df1d348f37eca91dc)|主线|
|`feat/F-quality`|—|—|[df63ebe5](https://github.com/Peanora/HANSER/commit/df63ebe5bbe133c55cf362df2e07f33cc7063f38)|主线|
|`feat/F-release`|—|—|[4e550c5a](https://github.com/Peanora/HANSER/commit/4e550c5aaa6cf1ab7304ba19005b175f502e5b38)|主线|
|`feat/F-release-sync`|—|—|[7d049138](https://github.com/Peanora/HANSER/commit/7d049138e4ef85156115dfc90aa2a9d97ae8ded7)|主线|
|`feat/F-repository`|—|—|[b5210f2d](https://github.com/Peanora/HANSER/commit/b5210f2d6194927ae78b5e98bf1fa1772db25456)|主线|
|`feat/F-server-check`|—|—|[9c9525d4](https://github.com/Peanora/HANSER/commit/9c9525d4d0b6aa846c97e4137927b6fa95db8684)|主线|
|`feat/F-server-markers`|—|—|[243a593a](https://github.com/Peanora/HANSER/commit/243a593af0a28adef97949073a21e64cf1d99fac)|主线|
|`feat/F-status-archive`|—|—|[778cbe59](https://github.com/Peanora/HANSER/commit/778cbe59511e5991ee62ee223d22616db846fac7)|主线|
|`feat/F-test-fail-proof`|—|—|[c3cd250a](https://github.com/Peanora/HANSER/commit/c3cd250a1c5667f62954727a395e51efd3acdf80)|主线|
|`feat/a-coder-refactor-and-selfcheck`|—|—|[b48bcfb2](https://github.com/Peanora/HANSER/commit/b48bcfb258d21cfff4a85ad06c3b5c2120ae8125)|主线|
|`feat/a-contracts-and-frontend-split`|—|—|[1c2499f9](https://github.com/Peanora/HANSER/commit/1c2499f965df9d07a1ad6e2f9e45a2bef8417369)|主线|
|`feat/a-delivery-refactor`|—|—|[dce68834](https://github.com/Peanora/HANSER/commit/dce6883417f1fd3343b726643c6d2286a3e0cacb)|主线|
|`feat/a-fix-sqlite-ebusy`|—|—|[eee668c0](https://github.com/Peanora/HANSER/commit/eee668c05de5b96ca5181759baefb0983a1f3316)|主线|
|`feat/a-split-delivery-service`|—|—|[ef2550e1](https://github.com/Peanora/HANSER/commit/ef2550e13a286238ed276813bed877b3d0f95a0e)|主线|
|`feat/a-task-actuals`|—|—|[f78e5115](https://github.com/Peanora/HANSER/commit/f78e5115ce1a57a0bb2150e43d05be9256512e14)|主线|
|`feat/a-workflow-driven-delivery`|—|—|[8982971e](https://github.com/Peanora/HANSER/commit/8982971eed1a5583c2869beddf12f21e1dda5087)|主线|
|`feat/arch-step-1`|[d55ee897](https://github.com/Peanora/HANSER/commit/d55ee89726eda55405d2fe6ac75427687304f22d)|主线|—|—|
|`feat/arch-step-2`|[1838eda7](https://github.com/Peanora/HANSER/commit/1838eda745305b132ea4a6cb8930ac1369295575)|主线|—|—|
|`feat/arch-step-3`|[bda7d279](https://github.com/Peanora/HANSER/commit/bda7d279ab44aee55acbcf619f514aab19913e75)|主线|—|—|
|`feat/arch-step-4`|[5f7ed4de](https://github.com/Peanora/HANSER/commit/5f7ed4decf3281723910e131d4ff59a2328a4d8a)|主线|—|—|
|`feat/arch-step-4-merged`|[b7d935ce](https://github.com/Peanora/HANSER/commit/b7d935cead6839ef4d99ce67295df29fa504240f)|主线|—|—|
|`feat/clarification-quick-options`|—|—|[8407e9d2](https://github.com/Peanora/HANSER/commit/8407e9d2fb7f37899647a299a147a1803a2d3d76)|主线|
|`feat/delivery-gate-console`|—|—|[50d48928](https://github.com/Peanora/HANSER/commit/50d48928b1cefc8afcff5c4775c6a11c859d163e)|主线|
|`feat/desktop-harness-refactor`|[81d9b7be](https://github.com/Peanora/HANSER/commit/81d9b7bede016a12c1f6c7f4f73028dfb6491bf8)|主线|[81d9b7be](https://github.com/Peanora/HANSER/commit/81d9b7bede016a12c1f6c7f4f73028dfb6491bf8)|主线|
|`feat/desktop-ui-cli-upgrade`|[62780226](https://github.com/Peanora/HANSER/commit/627802269a0185cd9997a282aae3f855ad137328)|主线|—|—|
|`feat/dynamic-supervisor-v2`|[e129065b](https://github.com/Peanora/HANSER/commit/e129065bae097fde664e85df96af46f2146b35d7)|主线|—|—|
|`feat/e-benchmark-patrol-bot`|—|—|[8c3b384b](https://github.com/Peanora/HANSER/commit/8c3b384bf40bd4f90be8d365c90ec65ff14256fd)|主线|
|`feat/e-dec19-polish`|—|—|[47e8cb05](https://github.com/Peanora/HANSER/commit/47e8cb051000f69d65e262264057b0e82bf1844c)|主线|
|`feat/e-self-improving-loop`|—|—|[7299fd88](https://github.com/Peanora/HANSER/commit/7299fd88dc357c08e6677a98848872e6e7f73443)|远端|
|`feat/fluid-white-studio-ui`|[6978833d](https://github.com/Peanora/HANSER/commit/6978833d179305e818665e70153884ffcd67b5bb)|主线|[6978833d](https://github.com/Peanora/HANSER/commit/6978833d179305e818665e70153884ffcd67b5bb)|主线|
|`feat/frontend-collab-workbench`|[586bcf34](https://github.com/Peanora/HANSER/commit/586bcf345f59a5fd9e1f451fdc0c869589c07529)|主线|—|—|
|`feat/frontend-visual-overhaul`|—|—|[fc793dc5](https://github.com/Peanora/HANSER/commit/fc793dc5a9063d87ebe38091e384d6467da6e615)|主线|
|`feat/l5-architecture-upgrades`|[b002b883](https://github.com/Peanora/HANSER/commit/b002b883136eaa5a9ec0d235b3f4eacf4cef5d41)|主线|—|—|
|`feat/macos-seatbelt-sandbox`|—|—|[4877b413](https://github.com/Peanora/HANSER/commit/4877b413744c8672a156018f2567a79a43c140d2)|主线|
|`feat/multi-app-multi-stack`|[9f405c12](https://github.com/Peanora/HANSER/commit/9f405c127712de5f1c47ab9e8209de414fd96c05)|主线|—|—|
|`feat/p0-p2-reliability-resident-bots`|[4f293825](https://github.com/Peanora/HANSER/commit/4f293825b70ead05d3b81a725fcadd9cf5de9bca)|主线|—|—|
|`feat/perf-and-fast-loop`|[f41fda00](https://github.com/Peanora/HANSER/commit/f41fda00bf5e75f806d554f414e5dac523dec643)|主线|—|—|
|`feat/pr-review-bot`|—|—|[0e221026](https://github.com/Peanora/HANSER/commit/0e2210261280534a530f300bf56941325e740fbf)|主线|
|`feat/progressive-multi-dev`|[87380814](https://github.com/Peanora/HANSER/commit/87380814fd669c42084dfa3b9139f2dff3c15692)|主线|—|—|
|`feat/remediation-all`|[f6969788](https://github.com/Peanora/HANSER/commit/f69697889dadc181a403c1c8b7bf4adfcfcfac42)|主线|[f6969788](https://github.com/Peanora/HANSER/commit/f69697889dadc181a403c1c8b7bf4adfcfcfac42)|主线|
|`feat/review-quick-options-and-source-v0-ux`|—|—|[c4fb9a3b](https://github.com/Peanora/HANSER/commit/c4fb9a3b467667858087ce3a467bad8b8c233aa7)|主线|
|`feat/root-context-report-governance`|[9963ac12](https://github.com/Peanora/HANSER/commit/9963ac12134649c371de0ee0ab51e1ea6690af6c)|主线|[9963ac12](https://github.com/Peanora/HANSER/commit/9963ac12134649c371de0ee0ab51e1ea6690af6c)|主线|
|`feat/se-audit-remediation`|[8e82747e](https://github.com/Peanora/HANSER/commit/8e82747e10cb538e043ac11e8c38ad166d2e3c24)|主线|—|—|
|`feat/slim-pre-coding-pipeline`|[ffa96296](https://github.com/Peanora/HANSER/commit/ffa96296fd9cfa0984664ea7bbb87da04a57f895)|主线|[ffa96296](https://github.com/Peanora/HANSER/commit/ffa96296fd9cfa0984664ea7bbb87da04a57f895)|主线|
|`feat/stress-test-p1-p9`|`7562de64`|本地|—|—|
|`feat/supervisor-autonomy-domain-packs`|[f86f1114](https://github.com/Peanora/HANSER/commit/f86f11141b72d1ba6d33584a875a1eba8ac02b22)|主线|—|—|
|`feat/universal-delivery-waves`|[201aa836](https://github.com/Peanora/HANSER/commit/201aa8365d66d314651be0743a2d0ea66e36093d)|主线|—|—|
|`feat/verification-auto-repair`|—|—|[3b913b4a](https://github.com/Peanora/HANSER/commit/3b913b4aeafab349a6560e9a41de2f481dfd888a)|主线|
|`fix/a-parent-delivery-commit`|[2bc50d77](https://github.com/Peanora/HANSER/commit/2bc50d772be8fee113ef3a288c9a4c0f45effcce)|主线|[2bc50d77](https://github.com/Peanora/HANSER/commit/2bc50d772be8fee113ef3a288c9a4c0f45effcce)|主线|
|`fix/a-release-pass-rtm`|[227ff96c](https://github.com/Peanora/HANSER/commit/227ff96cbf6aa387d91ed86f1853693ca14f3685)|主线|[227ff96c](https://github.com/Peanora/HANSER/commit/227ff96cbf6aa387d91ed86f1853693ca14f3685)|主线|
|`fix/active-runs-delete-order`|—|—|[58d267f1](https://github.com/Peanora/HANSER/commit/58d267f1aaad95018378f191a0348be1159ff937)|主线|
|`fix/c-structured-exit-criteria`|[b3f1d4e0](https://github.com/Peanora/HANSER/commit/b3f1d4e0b9f0280cb473c44c8c1705541c8d2abe)|主线|[b3f1d4e0](https://github.com/Peanora/HANSER/commit/b3f1d4e0b9f0280cb473c44c8c1705541c8d2abe)|主线|
|`fix/codex-receipt-recovery`|—|—|[62250301](https://github.com/Peanora/HANSER/commit/6225030148d8182f91ea6b6f3273fba3d2579ba1)|主线|
|`fix/e2e-multi-module-whitebox`|[f2a490da](https://github.com/Peanora/HANSER/commit/f2a490dafad2b1a53a9507ef0c6b458fc0bce40e)|主线|—|—|
|`fix/execution-tabs-polish`|—|—|[36f34cad](https://github.com/Peanora/HANSER/commit/36f34cadd80933b29d019d5122625c7d28ed8d04)|主线|
|`fix/spec-handoff-nonweb`|—|—|[93a1b609](https://github.com/Peanora/HANSER/commit/93a1b609df3b19f1124085efff9c9e63a4b4ef90)|主线|
|`fix/spec-nfr-coverage`|—|—|[2f918f41](https://github.com/Peanora/HANSER/commit/2f918f41567f9d987e1aabd131acbca699be338c)|主线|
|`fix/verification-planning-data-limit`|—|—|[7ade4743](https://github.com/Peanora/HANSER/commit/7ade47430d54a1b5d7e39d2062af8c3309afd0f3)|主线|
|`huoliyi/fix-windows-test-spawn`|—|—|[35968e0d](https://github.com/Peanora/HANSER/commit/35968e0df4b6158723f1eae28bd5e6f34026af27)|远端|
|`main`|[349f6eda](https://github.com/Peanora/HANSER/commit/349f6edaffd213c45e79992d664e3feec3e015c2)|主线|[5cb01554](https://github.com/Peanora/HANSER/commit/5cb0155459388caa5f18438083c6e927d30a05ef)|主线|
|`merge/a1-a7-integration`|—|—|[bae9a153](https://github.com/Peanora/HANSER/commit/bae9a1536797821ec768c46479f0e11c9b0aba3a)|主线|
|`qi-lgtm-frontend-workbench`|—|—|[cde54356](https://github.com/Peanora/HANSER/commit/cde54356c0eedc726470858a00d5e321c8806430)|主线|
|`recommend-unity-workflow-demo`|[c36ceba4](https://github.com/Peanora/HANSER/commit/c36ceba4376a93debd1c221263648fc77173ef31)|主线|—|—|
|`霍利屹`|—|—|[0abeb466](https://github.com/Peanora/HANSER/commit/0abeb4660d697209fb111b4811fd930ee6a982c5)|主线|
|`霍利屹-同候选复验接续`|—|—|[0808c1c3](https://github.com/Peanora/HANSER/commit/0808c1c3b656e8152367b7143547ab2da6d8b9ac)|主线|

## GitHub PR 来源头及试合并

来源头指提交 PR 的分支版本。试合并列仅记录 GitHub 额外生成的临时对象。PR 的批准、关闭和合并情况请查看各自页面。

|PR|来源头|归属|试合并|来源头标题|
|---|---|---|---|---|
|[#1](https://github.com/Peanora/HANSER/pull/1)|[cb389a51](https://github.com/Peanora/HANSER/commit/cb389a5159f3cdf679323af427165a8a2a70e0ca)|主线|—|docs: clarify code review branch and PR baseline|
|[#2](https://github.com/Peanora/HANSER/pull/2)|[b2526f2b](https://github.com/Peanora/HANSER/commit/b2526f2b0e143cdffe6cca45250f90e8af366767)|主线|—|Bind planned rework to verified candidate feedback|
|[#3](https://github.com/Peanora/HANSER/pull/3)|[bbe64ff1](https://github.com/Peanora/HANSER/commit/bbe64ff136b64afeba4f679cd6066d02b1b2933d)|主线|—|王浩蒙 完成第5人软件预览和源码交付模块|
|[#4](https://github.com/Peanora/HANSER/pull/4)|[ecfa4e11](https://github.com/Peanora/HANSER/commit/ecfa4e11b88fb93f6cbbcc90d1e24b4e12648d45)|主线|—|feat: add versioned offline specification review workflow|
|[#5](https://github.com/Peanora/HANSER/pull/5)|[cde54356](https://github.com/Peanora/HANSER/commit/cde54356c0eedc726470858a00d5e321c8806430)|主线|—|feat(frontend): 三栏工作台、目录导航与简洁模式（QI-LGTM）|
|[#6](https://github.com/Peanora/HANSER/pull/6)|[fc793dc5](https://github.com/Peanora/HANSER/commit/fc793dc5a9063d87ebe38091e384d6467da6e615)|主线|—|feat(ui): upgrade workbench visual system and side-by-side task inspector|
|[#7](https://github.com/Peanora/HANSER/pull/7)|[50d48928](https://github.com/Peanora/HANSER/commit/50d48928b1cefc8afcff5c4775c6a11c859d163e)|主线|—|Verify delivery command clipboard and document manifest API|
|[#8](https://github.com/Peanora/HANSER/pull/8)|[8407e9d2](https://github.com/Peanora/HANSER/commit/8407e9d2fb7f37899647a299a147a1803a2d3d76)|主线|—|Keep clarification choices outside answer labels|
|[#9](https://github.com/Peanora/HANSER/pull/9)|[b47a86a6](https://github.com/Peanora/HANSER/commit/b47a86a6eae95ded060d8f628d879f49e07d4cf7)|主线|—|docs(readme): upgrade README overview with architecture diagram and screenshots|
|[#10](https://github.com/Peanora/HANSER/pull/10)|[36f34cad](https://github.com/Peanora/HANSER/commit/36f34cadd80933b29d019d5122625c7d28ed8d04)|主线|—|style(ui): streamline delivery-station wrappers, hashes, and empty states|
|[#11](https://github.com/Peanora/HANSER/pull/11)|[3b913b4a](https://github.com/Peanora/HANSER/commit/3b913b4aeafab349a6560e9a41de2f481dfd888a)|主线|—|test(verification): add unit tests for browserLimits relocation and multi-page UI repair|
|[#12](https://github.com/Peanora/HANSER/pull/12)|[4877b413](https://github.com/Peanora/HANSER/commit/4877b413744c8672a156018f2567a79a43c140d2)|主线|—|fix(sandbox): keep macOS planned-worker Unix socket under sockaddr_un limit and forward proxy env|
|[#13](https://github.com/Peanora/HANSER/pull/13)|[8b25b696](https://github.com/Peanora/HANSER/commit/8b25b696b1e22e9567896b063a9a57a861dd20fa)|主线|—|需求模块前端优化|
|[#14](https://github.com/Peanora/HANSER/pull/14)|[c4fb9a3b](https://github.com/Peanora/HANSER/commit/c4fb9a3b467667858087ce3a467bad8b8c233aa7)|主线|—|fix(ui): clarify v0 active status and collapse change editor by default in source tab|
|[#15](https://github.com/Peanora/HANSER/pull/15)|[7ade4743](https://github.com/Peanora/HANSER/commit/7ade47430d54a1b5d7e39d2062af8c3309afd0f3)|主线|—|fix(verification): raise planningData copyData cap from 2 MiB to 8 MiB to prevent multi-agent review lockouts|
|[#16](https://github.com/Peanora/HANSER/pull/16)|[0abeb466](https://github.com/Peanora/HANSER/commit/0abeb4660d697209fb111b4811fd930ee6a982c5)|主线|—|fix: isolate project test runtime without changing sealed launchers|
|[#17](https://github.com/Peanora/HANSER/pull/17)|[0808c1c3](https://github.com/Peanora/HANSER/commit/0808c1c3b656e8152367b7143547ab2da6d8b9ac)|主线|—|fix: bound checklist repair and restore verified deliveries|
|[#18](https://github.com/Peanora/HANSER/pull/18)|[a39f8c64](https://github.com/Peanora/HANSER/commit/a39f8c64626130116a054885ef44885921907f7c)|主线|—|feat(delivery): add one-click live preview for delivered ZIP archives|
|[#19](https://github.com/Peanora/HANSER/pull/19)|[0e221026](https://github.com/Peanora/HANSER/commit/0e2210261280534a530f300bf56941325e740fbf)|主线|—|feat(ci): add automated PR Review Bot with checks and OpenAI-compatible AI review|
|[#20](https://github.com/Peanora/HANSER/pull/20)|[c2981ace](https://github.com/Peanora/HANSER/commit/c2981acebd3af382342e7ef460dc2abfe9e853f0)|主线|—|fix(review): reject missing evidence and unverified bug closure|
|[#21](https://github.com/Peanora/HANSER/pull/21)|[947a744d](https://github.com/Peanora/HANSER/commit/947a744d30bafddd24c94e4a455796ec0cb9b76a)|主线|189d05b1|fix(review): retain pending defect verification at release gate|
|[#22](https://github.com/Peanora/HANSER/pull/22)|[df63ebe5](https://github.com/Peanora/HANSER/commit/df63ebe5bbe133c55cf362df2e07f33cc7063f38)|主线|—|ci(F): 使用规范化的测试临时目录|
|[#23](https://github.com/Peanora/HANSER/pull/23)|[4e550c5a](https://github.com/Peanora/HANSER/commit/4e550c5aaa6cf1ab7304ba19005b175f502e5b38)|主线|—|docs(F): 建立语义化版本与发布记录|
|[#24](https://github.com/Peanora/HANSER/pull/24)|[b5210f2d](https://github.com/Peanora/HANSER/commit/b5210f2d6194927ae78b5e98bf1fa1772db25456)|主线|—|chore(F): 登记共享文件归属与仓库盘点|
|[#25](https://github.com/Peanora/HANSER/pull/25)|[2bf23364](https://github.com/Peanora/HANSER/commit/2bf23364a5cbbccf096380134e318d4335cac4a6)|主线|—|feat(F): 按冲刺窗口统计 Git 和 PR 贡献|
|[#26](https://github.com/Peanora/HANSER/pull/26)|[2e75fe07](https://github.com/Peanora/HANSER/commit/2e75fe071d70126b3c8deebadd33fbf818636e80)|主线|—|refactor(F): 移除废弃的模拟记录读取入口|
|[#27](https://github.com/Peanora/HANSER/pull/27)|[9807e6b7](https://github.com/Peanora/HANSER/commit/9807e6b7006186785c44935df1d348f37eca91dc)|主线|—|test(F): 验证 lint 拦截 200 行函数|
|[#28](https://github.com/Peanora/HANSER/pull/28)|[9c9525d4](https://github.com/Peanora/HANSER/commit/9c9525d4d0b6aa846c97e4137927b6fa95db8684)|主线|—|build(F): 增加后端 JavaScript 类型检查入口|
|[#29](https://github.com/Peanora/HANSER/pull/29)|[414281c0](https://github.com/Peanora/HANSER/commit/414281c0b6d84985cc4cfe8fb7ab3bf367d7ca85)|主线|—|docs(F): 将现行能力和历史记录对齐|
|[#30](https://github.com/Peanora/HANSER/pull/30)|[49832c03](https://github.com/Peanora/HANSER/commit/49832c03f84ebde61edd7516d37018d7f09ee325)|主线|—|refactor(d): split schedule helpers to satisfy lint limits|
|[#31](https://github.com/Peanora/HANSER/pull/31)|[bae9a153](https://github.com/Peanora/HANSER/commit/bae9a1536797821ec768c46479f0e11c9b0aba3a)|主线|—|docs: distinguish pre-merge review snapshot from integration status|
|[#32](https://github.com/Peanora/HANSER/pull/32)|[7d049138](https://github.com/Peanora/HANSER/commit/7d049138e4ef85156115dfc90aa2a9d97ae8ded7)|主线|—|chore(F): 同步阶段版本与集成验收记录|
|[#33](https://github.com/Peanora/HANSER/pull/33)|[c3cd250a](https://github.com/Peanora/HANSER/commit/c3cd250a1c5667f62954727a395e51efd3acdf80)|主线|—|test(F): verify failing test blocks PR merge via branch protection (F-1)|
|[#34](https://github.com/Peanora/HANSER/pull/34)|[581a17f4](https://github.com/Peanora/HANSER/commit/581a17f4ae4d0328e96abb831f65b6d41e461fac)|主线|—|docs(F): archive F-1, F-2, and F-3 branch protection and CI gate evidence|
|[#35](https://github.com/Peanora/HANSER/pull/35)|[243a593a](https://github.com/Peanora/HANSER/commit/243a593af0a28adef97949073a21e64cf1d99fac)|主线|—|build(F): 补齐后端文件的类型检查标记|
|[#36](https://github.com/Peanora/HANSER/pull/36)|[778cbe59](https://github.com/Peanora/HANSER/commit/778cbe59511e5991ee62ee223d22616db846fac7)|主线|—|docs(F): 补齐冲刺前 STATUS 历史归档|
|[#37](https://github.com/Peanora/HANSER/pull/37)|[b8e5d44e](https://github.com/Peanora/HANSER/commit/b8e5d44e560751a7edd19385238ef49979bbb331)|主线|—|Merge branch 'main' into feat/D2-wideband-delphi|
|[#38](https://github.com/Peanora/HANSER/pull/38)|[9087055c](https://github.com/Peanora/HANSER/commit/9087055c162032f4a4a44d92b1d18b35e88fea54)|主线|—|Merge branch 'feat/D2-wideband-delphi' into feat/D3-requirement-driven-wbs|
|[#39](https://github.com/Peanora/HANSER/pull/39)|[58d267f1](https://github.com/Peanora/HANSER/commit/58d267f1aaad95018378f191a0348be1159ff937)|主线|—|fix(a): stop deleting runs from activeRuns before final persist|
|[#40](https://github.com/Peanora/HANSER/pull/40)|[f78e5115](https://github.com/Peanora/HANSER/commit/f78e5115ce1a57a0bb2150e43d05be9256512e14)|主线|—|feat(a): record per-task measured actuals for psp deviation|
|[#41](https://github.com/Peanora/HANSER/pull/41)|[0aa45aa7](https://github.com/Peanora/HANSER/commit/0aa45aa786aa6a3aa6f7733da11230f9f917d582)|主线|—|feat(d): add risk register with rework-driven probability escalation|
|[#42](https://github.com/Peanora/HANSER/pull/42)|[783202fc](https://github.com/Peanora/HANSER/commit/783202fcc39de8d67fbcf6bdf711328bacd31f1c)|主线|—|refactor(d): split estimate deviation helpers|
|[#43](https://github.com/Peanora/HANSER/pull/43)|[5912e596](https://github.com/Peanora/HANSER/commit/5912e59601681ef5ea378051ea7842774467e103)|主线|—|docs(d): record risk register integration in review log|
|[#44](https://github.com/Peanora/HANSER/pull/44)|[d889934e](https://github.com/Peanora/HANSER/commit/d889934e9c0a87835fea9fc0949514e82f1f65fa)|主线|—|feat(d): drive risk register through planning, rework and review|
|[#45](https://github.com/Peanora/HANSER/pull/45)|[1fcb203b](https://github.com/Peanora/HANSER/commit/1fcb203ba33a1647a77799d2ed9c39b0c1298a78)|主线|—|fix(e): forward deviationHistory to PSP report and show measured actuals independently|
|[#46](https://github.com/Peanora/HANSER/pull/46)|[508bfcd2](https://github.com/Peanora/HANSER/commit/508bfcd27aef2f9935df6c165af4206a3386703a)|主线|—|fix(e): avoid slice(0, 3) in resolveOverallStatus to satisfy E-1 check|
|[#47](https://github.com/Peanora/HANSER/pull/47)|[0c406dc1](https://github.com/Peanora/HANSER/commit/0c406dc16e8091019589e0e3525649adb6961821)|主线|—|test(e): tag HTTP delivery fixture test with all 3 covered REQs ([REQ-001][REQ-002][REQ-003])|
|[#48](https://github.com/Peanora/HANSER/pull/48)|[221f9acb](https://github.com/Peanora/HANSER/commit/221f9acbb5994ef5105d94c4cb90bdb3dc716e9a)|主线|—|docs(d): close out D acceptance status|
|[#49](https://github.com/Peanora/HANSER/pull/49)|[36a204cd](https://github.com/Peanora/HANSER/commit/36a204cd2622e194b1d563b71fc57b2b594fdcbb)|主线|—|fix(e): classify tracked issues against the delivered commit|
|[#50](https://github.com/Peanora/HANSER/pull/50)|[6a52b70f](https://github.com/Peanora/HANSER/commit/6a52b70fc1409ec65742f227e3d89978f4b45e99)|主线|—|docs(e): specify Windows ZIP cold-start environment|
|[#51](https://github.com/Peanora/HANSER/pull/51)|[2bc50d77](https://github.com/Peanora/HANSER/commit/2bc50d772be8fee113ef3a288c9a4c0f45effcce)|主线|—|fix(a): propagate verified parent delivery commit and runId to release PSP params|
|[#52](https://github.com/Peanora/HANSER/pull/52)|[011eea6c](https://github.com/Peanora/HANSER/commit/011eea6c5831b52585091fee09ccf17700f502ea)|主线|—|docs(a): finalize stage 6 integration report, log, and A acceptance check on 5cc0b7c|
|[#53](https://github.com/Peanora/HANSER/pull/53)|[856bf255](https://github.com/Peanora/HANSER/commit/856bf25520e2b62cec3f139a544e80b19f1e3cc1)|主线|—|test(e): cover LLM usage, MCP storage and transports, and Factory handoffs (E8)|
|[#54](https://github.com/Peanora/HANSER/pull/54)|[2bd78817](https://github.com/Peanora/HANSER/commit/2bd78817983184dab02c93ed56a69480ef20dd52)|主线|—|fix(e): 恢复模型预算与缓存统计，展示各阶段用量并保护浏览器验收上下文|
|[#55](https://github.com/Peanora/HANSER/pull/55)|[8c3b384b](https://github.com/Peanora/HANSER/commit/8c3b384bf40bd4f90be8d365c90ec65ff14256fd)|主线|—|feat(context): expand coder turn budget to 48k and inject semantic turn memory on compaction|
|[#56](https://github.com/Peanora/HANSER/pull/56)|[2f918f41](https://github.com/Peanora/HANSER/commit/2f918f41567f9d987e1aabd131acbca699be338c)|主线|—|fix(spec): count non-functional requirements in coverage|
|[#57](https://github.com/Peanora/HANSER/pull/57)|[62250301](https://github.com/Peanora/HANSER/commit/6225030148d8182f91ea6b6f3273fba3d2579ba1)|主线|—|fix(codex): recover complete text receipts after in-turn diagnostics|
|[#58](https://github.com/Peanora/HANSER/pull/58)|[47e8cb05](https://github.com/Peanora/HANSER/commit/47e8cb051000f69d65e262264057b0e82bf1844c)|主线|—|fix(e): auto-finalize verified incremental layers on read stall and harden E2E plan ID repair|
|[#59](https://github.com/Peanora/HANSER/pull/59)|[631b06a9](https://github.com/Peanora/HANSER/commit/631b06a96dd84ec0d00c68b888d2feed7ce449d9)|主线|—|refactor(examples): 拆分 CSV 引号内外解析逻辑并说明与原包的差异|
|[#60](https://github.com/Peanora/HANSER/pull/60)|[93a1b609](https://github.com/Peanora/HANSER/commit/93a1b609df3b19f1124085efff9c9e63a4b4ef90)|主线|—|fix(desktop): 渲染进程崩溃后恢复工作台并限制连续重载|
|[#61](https://github.com/Peanora/HANSER/pull/61)|[174568d3](https://github.com/Peanora/HANSER/commit/174568d376f46f1cd91a0e1364a45212ea96ada1)|主线|—|docs(e): add empirical Benchmark Evaluation and mechanism ablation report|
|[#62](https://github.com/Peanora/HANSER/pull/62)|[0f47f6ee](https://github.com/Peanora/HANSER/commit/0f47f6ee6e83323be6b7b1a9b88a3edfca6f2167)|远端|a2d4a987|docs(examples): 补充 PathFinder 路径规划 SDK 交付案例与独立验收复现|
|[#63](https://github.com/Peanora/HANSER/pull/63)|[af4cc1cc](https://github.com/Peanora/HANSER/commit/af4cc1cccf350d840e88b141b464a839438acc1d)|远端|5cdd7660|docs(examples): 补充 P5 账单核销 CLI 交付案例与独立复验|
|[#64](https://github.com/Peanora/HANSER/pull/64)|[f2a8b07c](https://github.com/Peanora/HANSER/commit/f2a8b07c98761e1f7cdb442e4f7b74714486ad14)|远端|dcf0fa3f|docs(examples): 补齐 P7/P8 压测交付源码、单测与复验工具的开箱用法|
|[#65](https://github.com/Peanora/HANSER/pull/65)|[35968e0d](https://github.com/Peanora/HANSER/commit/35968e0df4b6158723f1eae28bd5e6f34026af27)|远端|2b734b54|fix(coder): isolate Windows MXC unit tests without nested Node launches|
|[#66](https://github.com/Peanora/HANSER/pull/66)|[e61b9955](https://github.com/Peanora/HANSER/commit/e61b99556dc83743ef0cf9a965eaec34a9f39028)|远端|e90008e7|test(p6): sync verified Taskflow release and record six offline acceptance checks|

## 主线历史中的全部合并提交

按作者时间排序。第一父提交通常是执行合并时所在分支的前一版本。本表还包括先在子分支合并、后来随子分支进入主线的记录。

|日期|合并提交|第一父提交|其余父提交|标题|
|---|---|---|---|---|
|11-14|[87cbde04](https://github.com/Peanora/HANSER/commit/87cbde043c33db1b361b68f966eec981f515b060)|1b67bb6d|8135242c|merge verified scheduling and verification foundations|
|11-14|[2ac1b867](https://github.com/Peanora/HANSER/commit/2ac1b86790497dc8b175e02fd6993b82f5fa112e)|c4e727d7|3cb8e703|merge reviewed model credential redaction guards|
|11-14|[d50c3f8a](https://github.com/Peanora/HANSER/commit/d50c3f8afcddf9b9ed5ee60909bc87ecf4cdf03e)|68def470|8413772f|merge verified test proposal model adapter|
|11-14|[f8a4dae6](https://github.com/Peanora/HANSER/commit/f8a4dae6021b255c397e7c479af82ed43fe21847)|1876b270|f17671f4|merge: combine source versioning with owned repair wiring|
|11-14|[c4f6dffa](https://github.com/Peanora/HANSER/commit/c4f6dffa9644b05652ad3773921123f26246a8a9)|620246d4|aab51092|merge: retain verified source release records|
|11-14|[5ec6e13d](https://github.com/Peanora/HANSER/commit/5ec6e13df08223551f30e6c0f5425e27c9d48beb)|1f3dc5e8|af093b3c|merge: verify canonical Windows source workspaces|
|11-14|[7c3d0ef8](https://github.com/Peanora/HANSER/commit/7c3d0ef89f8b6f78ea76ffd3e29f7137f1bc88ad)|769ca289|a6668e3b|merge: retain stable Windows path fix in pending verification work|
|11-14|[fd48003e](https://github.com/Peanora/HANSER/commit/fd48003e82c08f1219f3607c4d96606f67b03f10)|6a308835|eb78c551|merge: include the pause handoff in the saved candidate|
|11-21|[15c2cd6d](https://github.com/Peanora/HANSER/commit/15c2cd6dad77fdef7469f7400c9cc58d59dfc7dc)|171aaa6d|cb389a51|Merge pull request #1 from Peanora/codex/code-review|
|11-21|[abad8001](https://github.com/Peanora/HANSER/commit/abad80014e8eb4fce7cde9b6ba3a68573860ef59)|ee886fbe|15c2cd6d|Merge main into codex/workspace-ui|
|11-25|[f8f3e8bc](https://github.com/Peanora/HANSER/commit/f8f3e8bcb534747e0a04fea358d4a0166570e5bc)|15c2cd6d|b2526f2b|Merge pull request #2 from Peanora/codex/planned-candidate-rework|
|11-25|[ed3b2090](https://github.com/Peanora/HANSER/commit/ed3b2090afcb8102aacc3427eabdbac3ae382597)|f8f3e8bc|bbe64ff1|Merge pull request #3 from Peanora/codex/planned-delivery|
|11-25|[22cff585](https://github.com/Peanora/HANSER/commit/22cff58559889dada67bd21e39a26ddd9be54ad4)|c6ddb8d4|ecfa4e11|Merge pull request #4 from Peanora/霍利屹|
|11-25|[b91f041e](https://github.com/Peanora/HANSER/commit/b91f041e925813f7519faec32b76eba7cc7fa18b)|22cff585|ed3b2090|Merge candidate rework and delivery into workspace UI|
|11-29|[dad9e517](https://github.com/Peanora/HANSER/commit/dad9e517e42cc9b39ddfca87f174b9b97cb8ca5d)|3f7761a8|fc793dc5|Merge pull request #6 from Peanora/feat/frontend-visual-overhaul|
|11-29|[7dc2f2b7](https://github.com/Peanora/HANSER/commit/7dc2f2b7f7d1c4b25e034d1b2478cfe6290346b0)|dad9e517|50d48928|Merge pull request #7 from Peanora/feat/delivery-gate-console|
|11-29|[41436c9c](https://github.com/Peanora/HANSER/commit/41436c9c13e9970d554386c2566b3752c546a0bc)|7dc2f2b7|8407e9d2|Merge pull request #8 from Peanora/feat/clarification-quick-options|
|11-29|[34d3039f](https://github.com/Peanora/HANSER/commit/34d3039fb08c316b0da8d572a3286e15c1e8b4b8)|0ce4a8f0|41436c9c|Merge origin/main into workspace UI|
|12-08|[bfed8a63](https://github.com/Peanora/HANSER/commit/bfed8a6391a0c08a6bbe6763320433740c8d35e4)|71da97d5|a39f8c64|Merge pull request #18 from Peanora/feat/one-click-live-preview|
|12-08|[86d69f9a](https://github.com/Peanora/HANSER/commit/86d69f9ab4185205b70e482b8bea970972022a72)|26accda9|bfed8a63|merge: integrate origin/main (PR #18) using sandboxed delivery preview architecture|
|12-08|[8ba3eb63](https://github.com/Peanora/HANSER/commit/8ba3eb632d72c577c66489680566739c71221d41)|7c42d2cb|0e221026|Merge pull request #19 from Peanora/feat/pr-review-bot|
|12-09|[c80a98c2](https://github.com/Peanora/HANSER/commit/c80a98c203d8b205270e49d1b538b57c89beaaa9)|dce68834|b48bcfb2|Merge branch 'feat/a-coder-refactor-and-selfcheck' into feat/a-workflow-driven-delivery|
|12-09|[2eeee5e1](https://github.com/Peanora/HANSER/commit/2eeee5e196b2dadf62e361182451cfe36390df7a)|7d03e07f|2e75fe07|Merge pull request #26 from Peanora/feat/F-assets|
|12-09|[40040759](https://github.com/Peanora/HANSER/commit/400407597b960d77cfed839c87b2d66408f9c036)|64d0bbf9|b5210f2d|Merge pull request #24 from Peanora/feat/F-repository|
|12-09|[64d0bbf9](https://github.com/Peanora/HANSER/commit/64d0bbf9adb363ac82f580c3018a0e6bcbad6a04)|a978ea81|df63ebe5|Merge pull request #22 from Peanora/feat/F-quality|
|12-09|[7d03e07f](https://github.com/Peanora/HANSER/commit/7d03e07fca32ad5c7e9416c9eeac43b538689337)|b237870d|2bf23364|Merge pull request #25 from Peanora/feat/F-contributions|
|12-09|[b237870d](https://github.com/Peanora/HANSER/commit/b237870d7aa566ed8bfadab9f27ae0ee2d1a2fde)|40040759|4e550c5a|Merge pull request #23 from Peanora/feat/F-release|
|12-09|[9c816ca6](https://github.com/Peanora/HANSER/commit/9c816ca6bbdfe738fc35bf9fec21c259b9355fc8)|ededb9c3|414281c0|Merge pull request #29 from Peanora/feat/F-docs|
|12-09|[ededb9c3](https://github.com/Peanora/HANSER/commit/ededb9c3c485d35104cbb0f34c016ba2d918e743)|2eeee5e1|9c9525d4|Merge pull request #28 from Peanora/feat/F-server-check|
|12-09|[2b106112](https://github.com/Peanora/HANSER/commit/2b106112960ee67c4704d618c4a0ce593a43ae6f)|c1691b8c|dce68834|Merge remote-tracking branch 'origin/feat/a-delivery-refactor' into merge/a1-a7-integration|
|12-09|[f97f658b](https://github.com/Peanora/HANSER/commit/f97f658ba8a446dd8b39302b43d44ea49dca3ec2)|2b106112|eee668c0|Merge remote-tracking branch 'origin/feat/a-fix-sqlite-ebusy' into merge/a1-a7-integration|
|12-09|[60d81518](https://github.com/Peanora/HANSER/commit/60d81518edb1f908d60fb67b5571bd0673a62a59)|f97f658b|ef2550e1|Merge A3 service split while preserving A5 shutdown drain|
|12-09|[c1fbce69](https://github.com/Peanora/HANSER/commit/c1fbce69c822b0b385ff1dc2f635137cfd4f2bf4)|e9864181|1c2499f9|Merge remote-tracking branch 'origin/feat/a-contracts-and-frontend-split' into merge/a1-a7-integration|
|12-09|[d1f26796](https://github.com/Peanora/HANSER/commit/d1f26796adcb7d3b85cbf86999ed59444d80b27f)|60d81518|b48bcfb2|Merge remote-tracking branch 'origin/feat/a-coder-refactor-and-selfcheck' into merge/a1-a7-integration|
|12-09|[e9864181](https://github.com/Peanora/HANSER/commit/e9864181c77db75e44445b0ba2acf2f676e3e4d6)|d1f26796|8982971e|Merge remote-tracking branch 'origin/feat/a-workflow-driven-delivery' into merge/a1-a7-integration|
|12-09|[ed23ace7](https://github.com/Peanora/HANSER/commit/ed23ace73dbcf64871a2ed1532db3a817e0e95a7)|c1fbce69|8beb66cc|Merge remote-tracking branch 'origin/docs/a-integration-plan' into merge/a1-a7-integration|
|12-09|[908da0fd](https://github.com/Peanora/HANSER/commit/908da0fd5c948160d60e46ef7f46640fbaa4a5cd)|c1691b8c|bae9a153|Merge A1–A7 integration (#31)|
|12-09|[2f7489b4](https://github.com/Peanora/HANSER/commit/2f7489b422b27ba19e1e735dcac042880577acfa)|5bb2ac36|947a744d|Merge pull requests #20 and #21 from Peanora/feat/B-review-process|
|12-09|[c602b718](https://github.com/Peanora/HANSER/commit/c602b718a55caef0bd5a6b06344d98c959a360f6)|5bb2ac36|3c7c7102|Merge Stage 3: integrate Module B review subsystem (#20, #21) and fixtures|
|12-09|[b0c6eab9](https://github.com/Peanora/HANSER/commit/b0c6eab90c4b5ece2c7f35438f302eee5220affa)|c602b718|7d049138|Merge pull request #32 from Peanora/feat/F-release-sync|
|12-09|[bf401b1e](https://github.com/Peanora/HANSER/commit/bf401b1e93dc1470cc1983f4eede15dc4c84b6c6)|b0c6eab9|581a17f4|Merge F-1/F-2/F-3 gate evidence archive (feat/F-gate-evidence)|
|12-09|[040a0ed2](https://github.com/Peanora/HANSER/commit/040a0ed2380cfac944296325772233ab03215c49)|bf401b1e|243a593a|Merge F server @ts-check markers (feat/F-server-markers)|
|12-09|[eccbdc12](https://github.com/Peanora/HANSER/commit/eccbdc12938f05a5a3e90eb9cf8e25f2ed2a7c07)|d8f26158|92880109|Merge branch 'feat/D1-estimate-metrics' into feat/D2-wideband-delphi|
|12-09|[8bd23c06](https://github.com/Peanora/HANSER/commit/8bd23c064139305bcd169aa0d80babb4c390b6e2)|dc26ad85|eccbdc12|Merge branch 'feat/D2-wideband-delphi' into feat/D3-requirement-driven-wbs|
|12-09|[326126f2](https://github.com/Peanora/HANSER/commit/326126f269b908eb5dc7b1f7ea14005f89ed469e)|53f1b4a7|8bd23c06|Merge branch 'feat/D3-requirement-driven-wbs' into feat/D4a-estimate-deviation|
|12-09|[f71b03c0](https://github.com/Peanora/HANSER/commit/f71b03c0de0515fb36fbd4d5df7bfd0a7d0f6cad)|eccbdc12|49832c03|Merge branch 'feat/D1-estimate-metrics' into feat/D2-wideband-delphi|
|12-09|[9087055c](https://github.com/Peanora/HANSER/commit/9087055c162032f4a4a44d92b1d18b35e88fea54)|8bd23c06|f71b03c0|Merge branch 'feat/D2-wideband-delphi' into feat/D3-requirement-driven-wbs|
|12-09|[44c1eda0](https://github.com/Peanora/HANSER/commit/44c1eda00442e549071e8998e9586becbdb34a18)|326126f2|9087055c|Merge branch 'feat/D3-requirement-driven-wbs' into feat/D4a-estimate-deviation|
|12-10|[0b4dd7fe](https://github.com/Peanora/HANSER/commit/0b4dd7fe5a57fed9144e4d4f08475b6fb94d822f)|dac5c472|8867be8b|Merge branch 'feat/E1-no-fallbacks-exit-pip' into feat/E2-req-mapping-pairwise|
|12-10|[68b30821](https://github.com/Peanora/HANSER/commit/68b3082105a43f54cecc23f2c470755e4fcc1226)|100ca3b2|5912e596|Merge pull request #43 from Peanora/docs/D-wbs-schedule-risk|
|12-10|[d6cad019](https://github.com/Peanora/HANSER/commit/d6cad01955be290ed6e8164e83378de72d251d68)|68b30821|0aa45aa7|Merge pull request #41 from Peanora/feat/D5-risk-register|
|12-10|[7480e769](https://github.com/Peanora/HANSER/commit/7480e76932e7e798ec924639de23dbf9b41fdcd5)|d6cad019|49832c03|Merge pull request #30 from Peanora/feat/D1-estimate-metrics|
|12-10|[e1ae2a27](https://github.com/Peanora/HANSER/commit/e1ae2a279233dbe8ecba0fbefafb3ed3ed49e4e8)|7480e769|d889934e|Merge pull request #44 from Peanora/feat/D-integration-risk-snapshots|
|12-10|[b8e5d44e](https://github.com/Peanora/HANSER/commit/b8e5d44e560751a7edd19385238ef49979bbb331)|f71b03c0|e1ae2a27|Merge branch 'main' into feat/D2-wideband-delphi|
|12-10|[0452b502](https://github.com/Peanora/HANSER/commit/0452b502318534f657ec4537a8c18f053ece94e6)|07a52e7e|783202fc|Merge Module D WBS and estimate deviation (#38, #42)|
|12-10|[07a52e7e](https://github.com/Peanora/HANSER/commit/07a52e7e52d79548ad20972e65a32f1cdd4a5e6f)|bfbae135|b8e5d44e|Merge pull request #37 from Peanora/feat/D2-wideband-delphi|
|12-10|[bfbae135](https://github.com/Peanora/HANSER/commit/bfbae135f4f588851129f1771bf005b9a5b1bf10)|c62f5324|f78e5115|Merge pull request #40 from Peanora/feat/a-task-actuals|
|12-10|[c62f5324](https://github.com/Peanora/HANSER/commit/c62f53242bd2a62f3a5ab08e7dff42fbee272df0)|e1ae2a27|778cbe59|Merge pull request #36 from Peanora/feat/F-status-archive|
|12-10|[a060ee5a](https://github.com/Peanora/HANSER/commit/a060ee5ab02e31fe770024386414debfe0ed2d19)|05d71f38|afc350e8|Merge branch 'main' into feat/E-psp-estimate-deviation|
|12-10|[ef83321a](https://github.com/Peanora/HANSER/commit/ef83321abd447b170a40472e8f0868264abb83a9)|f049d7ee|b26a89fe|Merge remote-tracking branch 'origin/main' into feat/E-psp-estimate-deviation|
|12-10|[17461ce0](https://github.com/Peanora/HANSER/commit/17461ce08b32410d3d1398516c75cb4926726086)|b26a89fe|1fcb203b|Merge pull request #45 from Peanora/feat/E-psp-estimate-deviation|
|12-10|[5bb0121a](https://github.com/Peanora/HANSER/commit/5bb0121a8f65264265d56ce2e9b1031f3133fdb1)|8867be8b|17461ce0|fix(e): sync main (#45) and address all PR #46 review findings|
|12-10|[4429582a](https://github.com/Peanora/HANSER/commit/4429582ab16b91620c7e6ac4614edd7701af1551)|5bb0121a|227ff96c|Merge remote-tracking branch 'origin/fix/a-release-pass-rtm' into feat/E1-no-fallbacks-exit-pip|
|12-10|[7e9565d8](https://github.com/Peanora/HANSER/commit/7e9565d8d1079b7d49a0c1852ca9d20fe05c0d58)|4429582a|b3f1d4e0|Merge remote-tracking branch 'origin/fix/c-structured-exit-criteria' into feat/E1-no-fallbacks-exit-pip|
|12-10|[c900bf14](https://github.com/Peanora/HANSER/commit/c900bf149704da14b535b98a1be1012d1ed6a85e)|17461ce0|508bfcd2|Merge pull request #46 from Peanora/feat/E1-no-fallbacks-exit-pip|
|12-10|[f1694fdb](https://github.com/Peanora/HANSER/commit/f1694fdb06c5b4642a8cd47a68c6cd2777b79658)|0b4dd7fe|c900bf14|feat(e): sync main (#46), enforce [REQ-xxx] test tags, and keep Pairwise matrix green|
|12-10|[b76a6866](https://github.com/Peanora/HANSER/commit/b76a6866024af3c81950071b7e46a23cf4ffce6c)|c900bf14|0c406dc1|Merge pull request #47 from Peanora/feat/E2-req-mapping-pairwise|
|12-10|[3465ca87](https://github.com/Peanora/HANSER/commit/3465ca8780510c253c7ee63ffd32d8f6de122485)|b76a6866|221f9acb|Merge pull request #48 from Peanora/docs/D-closeout-status|
|12-11|[1e84f886](https://github.com/Peanora/HANSER/commit/1e84f88624cada5f55d32447a8c723031254dc71)|3465ca87|6a52b70f|Merge pull request #50 from Peanora/docs/E-integration-test-plan|
|12-11|[5cc0b7cb](https://github.com/Peanora/HANSER/commit/5cc0b7cb2d6717a7d0f6596b740ee809237a75d4)|1e84f886|36a204cd|Merge pull request #49 from Peanora/feat/E3-defect-amplification-error-defect|
|12-11|[e58ec7d7](https://github.com/Peanora/HANSER/commit/e58ec7d75f757a376dad7bb31c204c56f23406de)|5cc0b7cb|011eea6c|Merge pull request #52 from Peanora/docs/a-final-integration-report|
|12-11|[b7d935ce](https://github.com/Peanora/HANSER/commit/b7d935cead6839ef4d99ce67295df29fa504240f)|5f7ed4de|e58ec7d7|merge(arch): integrate main (e58ec7d) into feat/arch-step-4 (Step 1-4)|
|12-14|[3bbf78fa](https://github.com/Peanora/HANSER/commit/3bbf78fad7b85cd71c0dfd4734a421717dcc8b44)|9963ac12|6978833d|Merge feat/fluid-white-studio-ui: add pure-white fluid spatial flowchart outer canvas|
|12-14|[79f44973](https://github.com/Peanora/HANSER/commit/79f449732fd125f0747f3893d3b236d96abc640c)|3bbf78fa|9f405c12|Merge feat/multi-app-multi-stack: add multi-app archetypes, multi-stack adapters, and Docker dual-mode runtime|
|12-15|[12492019](https://github.com/Peanora/HANSER/commit/124920193d10d3e3ed38a9ddea64a4b30e37b571)|4156b82f|87380814|merge: integrate progressive multi-dev parallel architecture and self-rescue|
|12-15|[a861c5e6](https://github.com/Peanora/HANSER/commit/a861c5e654508b184649d8b1ba1644c455426ec8)|12492019|f2a490da|merge: integrate tool-driven E2E engine, Gemini reasoning fix, and rework safeguards|
|12-15|[6e6f291b](https://github.com/Peanora/HANSER/commit/6e6f291b4e50663510a5e86ce439b0578485a5bd)|a67e77ff|b7544842|merge: integrate codex/workflow-test-rework into main|
|12-15|[b825f89e](https://github.com/Peanora/HANSER/commit/b825f89ea669148bcc92cefa9731c552ac398066)|62780226|856bf255|merge: add E8 model usage, MCP and Factory coverage|
|12-15|[51fe284d](https://github.com/Peanora/HANSER/commit/51fe284d6099d2a94c5751719074ffcd55c50164)|b825f89e|b8b1b669|merge: integrate isolated WebTestBench with desktop dependencies|
|12-15|[759cb10f](https://github.com/Peanora/HANSER/commit/759cb10f93d48f93ff22906799dafd335282f3ee)|51fe284d|2bd78817|merge: display E live usage and workflow suggestions with desktop runtime controls|
|12-15|[fd4df965](https://github.com/Peanora/HANSER/commit/fd4df965e30f00c56681cf5ce4410c76cc78cb28)|759cb10f|8c3b384b|merge: integrate benchmark patrol, context memory and pause-aware coding recovery; keep automatic patrol offline|
|12-15|[bc58af24](https://github.com/Peanora/HANSER/commit/bc58af2490124b7434b7a6519a332dd3cd842c2f)|6d68a9e2|5923609b|merge: carry over multi-project evaluation and scale assessment from owned acceptance|
|12-15|[4f341a04](https://github.com/Peanora/HANSER/commit/4f341a048fd24710e32b29fdf9b7b4dffd464a84)|bc58af24|58d267f1|merge: port final persist ordering fix into the split lifecycle runner|
|12-15|[040da3fd](https://github.com/Peanora/HANSER/commit/040da3fd9c52caf648e1bc3ec57ad97793e68dca)|3abffcbd|db843d12|merge: anonymize the archived code review task and preserve current guides|
|12-15|[3abffcbd](https://github.com/Peanora/HANSER/commit/3abffcbdf97d24ff798cc582be5459d65394e513)|4f341a04|fc30bd5e|merge: retain detailed Delphi option types with the current round formatter|
|12-15|[f52d258e](https://github.com/Peanora/HANSER/commit/f52d258e578961aefb2e40cdf708a42b9330ec1f)|040da3fd|f34ba903, bd754ba3, 2bc50d77, 5f744c59, a3861e7c, 9807e6b7, c3cd250a|merge: reconcile previously integrated Studio, desktop, release and QA evidence histories|
|12-15|[9f01ee7e](https://github.com/Peanora/HANSER/commit/9f01ee7ea75a6d8d038ccc95656c86b6fec71adc)|f52d258e|147d50d9, 8b25b696, fd48003e, b47a86a6, 4877b413, c4fb9a3b, 3b913b4a, 36f34cad, 7ade4743, cde54356, 0808c1c3|merge: archive prior workspace, planned-worker and revalidation histories|
|12-17|[8b3d146e](https://github.com/Peanora/HANSER/commit/8b3d146e5665c27ea3c1c2a64eb729ecf872c15a)|e0da4013|62250301|Merge remote-tracking branch 'origin/fix/codex-receipt-recovery'|
|12-17|[66f738bd](https://github.com/Peanora/HANSER/commit/66f738bd2f75c67a235ab22fcac6ff1cc4e020f5)|8b3d146e|2f918f41|Merge remote-tracking branch 'origin/fix/spec-nfr-coverage'|
|12-18|[2d1b969f](https://github.com/Peanora/HANSER/commit/2d1b969fc073b0752c3c30fb94402a4e9f1b9f75)|87086ff2|201aa836|merge: integrate universal delivery Waves 0-7, Unity MCP bridge, and main-chat NL MCP connect|
|12-18|[c36ceba4](https://github.com/Peanora/HANSER/commit/c36ceba4376a93debd1c221263648fc77173ef31)|2d1b969f|81d9b7be|merge: integrate desktop harness UI refactor, interactive preview, and Windows taskbar icon|
|12-21|[de7aecc1](https://github.com/Peanora/HANSER/commit/de7aecc106b7c8a2edb9a20f6fdec94ecfa7a1fd)|c36ceba4|4f293825|merge: integrate supervisor-v1 autonomous delivery, resident bots, and cross-stack verification into main|
|12-21|[5053c38c](https://github.com/Peanora/HANSER/commit/5053c38c9f54a9a54bec93f0ae861fdef1f122af)|1c6eb3f9|47e8cb05|merge: integrate PR #58 (feat/e-dec19-polish) into main|
|12-21|[61fc24fc](https://github.com/Peanora/HANSER/commit/61fc24fccee45a3cccd75c41722b7e5a63925563)|5053c38c|b002b883|merge: integrate feat/l5-architecture-upgrades (L5 architecture, binary art pipeline, auto-milestone, Unity 6 guard) into main|
|12-22|[3cf2fa8a](https://github.com/Peanora/HANSER/commit/3cf2fa8a6c216f5dba553e6aa52b2a783d57e41d)|95f9c5be|631b06a9|Merge commit '631b06a9' into codex/integrate-1222|
|12-22|[67377391](https://github.com/Peanora/HANSER/commit/67377391729c5d7f8289bb944252a395817adb57)|71a1df2e|174568d3|Merge commit '174568d3' into codex/integrate-1222|
|12-22|[71a1df2e](https://github.com/Peanora/HANSER/commit/71a1df2e85a2c5c55d7be7eb328117f105b49319)|3cf2fa8a|93a1b609|Merge commit '93a1b609' into codex/integrate-1222|
|12-22|[f303e06a](https://github.com/Peanora/HANSER/commit/f303e06a11932cb018f27014fec11701783af0c3)|67377391|586bcf34|Merge branch 'feat/frontend-collab-workbench' into codex/integrate-1222|
|12-24|[a4bc2bde](https://github.com/Peanora/HANSER/commit/a4bc2bde40ae7fb78becf6a69b350e1d713590bd)|e2c0c1db|f86f1114|merge: integrate feat/supervisor-autonomy-domain-packs into main|

## 12 月 9 日清理前的 214 个分支头

逐项核对 [分支归档表](https://github.com/Peanora/HANSER/blob/5cb0155459388caa5f18438083c6e927d30a05ef/docs/team/branch-archive.md)。214 条记录均能唯一解析到本次采样的提交对象。原名称可能已被删除或指向新版本，查阅时以当时的提交号为准。

|历史名称|当时提交|本次归属|当时的提交标题|
|---|---|---|---|
|`codex/approved-card-actions`|`246e6813`|工作树|Project approved card-root editing and direct deletion contracts|
|`codex/architecture-convergence-20261203`|`d44347e9`|工作树|Converge engineering evidence and recover settled planning checkpoints|
|`codex/audit-api-modality`|`98a35883`|工作树|Bind API-only requirements to their approved HTTP evidence|
|`codex/audit-api-proof-recovery`|`8da74580`|引用日志|Explain missing approved HTTP proofs during checklist recovery|
|`codex/audit-approved-format-proof`|`b3786144`|工作树|Bind approved exact formats to executable acceptance proof|
|`codex/audit-approved-integer-range`|`5b4db1c8`|工作树|Compile bounded integer rejection from approved shared requirements|
|`codex/audit-approved-range-variants`|`ae230aed`|工作树|Corroborate equivalent approved integer range declarations|
|`codex/audit-approved-verification-formats`|`f4f4ca64`|工作树|Carry approved format checks into new verification requests|
|`codex/audit-browser-http-reference-diagnostic`|`f9e5463c`|工作树|Explain browser references against frozen same-requirement HTTP proofs|
|`codex/audit-browser-integer-range`|`70010408`|工作树|Match any exact witnessed out-of-range integer|
|`codex/audit-browser-negative`|`ee52fff2`|工作树|Bind approved negative HTTP evidence to native browser clicks|
|`codex/audit-capacity-proof-feedback`|`facce8f0`|工作树|Diagnose protected proof gaps in oversized browser repair drafts|
|`codex/audit-clear-capacity-advice`|`1a521437`|工作树|Plan exact browser clear cases within the existing step capacity|
|`codex/audit-clear-result-proof`|`138d9956`|工作树|Prove cleared error results without requiring visible empty controls|
|`codex/audit-conditional-browser-rejection`|`0432ba53`|工作树|Verify conditional browser HTTP rejection through UI readback|
|`codex/audit-engineering-repair-context`|`1a2aa554`|工作树|Preserve engineering draft fields during scoped rework|
|`codex/audit-equivalent-evidence-modalities`|`eecfcbab`|工作树|Recognize equivalent scoped HTTP and module evidence|
|`codex/audit-http-combined-proof`|`97b89a33`|工作树|Bind approved combined API requests to typed JSON responses|
|`codex/audit-http-draft-progress`|`64b3f32b`|工作树|Count verified HTTP witness progress in automatic delivery|
|`codex/audit-http-request-modality`|`d1b71b7d`|工作树|Require real HTTP proofs for approved request and document contracts|
|`codex/audit-http-typed-wording`|`f24715fa`|工作树|Recognize equivalent typed API request wording|
|`codex/audit-joint-verification-scopes`|`d1960501`|工作树|Infer task scopes for short joint verification proposals|
|`codex/audit-managed-git-long-paths`|`78afec83`|工作树|Support deep Windows paths in managed Git and local transport|
|`codex/audit-native-http-mime-proof`|`21bff590`|工作树|Cover malformed and ambiguous media types in the native scenario|
|`codex/audit-native-mxc-long-probe`|`2b006fca`|工作树|Keep the native sandbox probe within Windows path limits|
|`codex/audit-native-node-coverage`|`b77c8ed7`|工作树|Keep native test coverage clauses with their approved test scope|
|`codex/audit-native-spec-review-gate`|`e1d36ea7`|工作树|Wait for verification before measuring checklist fixture progress|
|`codex/audit-native-test-ownership`|`e2dbac70`|工作树|Bind explicit native Node test coverage to repository evidence|
|`codex/audit-native-visible-label`|`c531d141`|工作树|Run label calibration with the production browser defaults|
|`codex/audit-native-worker-reconnect-wait`|`d65d2e8b`|工作树|Wait for worker progress after the recovery lease transfers|
|`codex/audit-one-scope-worker`|`bb3d17d9`|工作树|Run single-scope approvals as whole-project Worker jobs|
|`codex/audit-owned-repo-proof`|`6b917925`|工作树|Classify repository evidence from each approved source obligation|
|`codex/audit-policy-eol`|`d870e4e0`|工作树|Pin source bytes for portable policy fingerprints|
|`codex/audit-prerequisite-proof-replay`|`cd1bb2f4`|工作树|Keep native test coverage clauses with their approved test scope|
|`codex/audit-prerequisite-repository-proof`|`02540832`|工作树|Keep complete repository proofs in their writing tasks|
|`codex/audit-publication-atomicity`|`0b8ec60e`|工作树|Keep staged run publication on the store save boundary|
|`codex/audit-publication-tdd`|`0203deb2`|工作树|Reproduce rejected project and run publication leaks|
|`codex/audit-retry-consent-fixture`|`d701a67a`|工作树|Decode the checklist consent fixture model context|
|`codex/audit-scope-readback-owner`|`98973d4e`|工作树|Cover disjoint runtime authors in verification scope inference|
|`codex/audit-scoped-project-layout`|`00c3e2fa`|工作树|Verify intermediate layout against exact planned descendant paths|
|`codex/audit-shared-range-preflight`|`7dc0095f`|工作树|Route proven shared range omissions to engineering repair|
|`codex/audit-spec-approval-handoff`|`90168bf7`|工作树|Revalidate the confirmed specification meeting before verification|
|`codex/audit-spec-review-disclosure`|`083b0918`|工作树|Open specification review when the run reaches confirmation|
|`codex/audit-stage-pending-format`|`dc658e7d`|工作树|Require acceptance design to resolve deferred format checks|
|`codex/audit-staged-http-progress-wait`|`17a30524`|工作树|Observe staged HTTP fixture progress within bounded idle waits|
|`codex/audit-theme-persistence-proof`|`f9baf9a7`|工作树|Align theme planning and bind persistence to the original URL|
|`codex/audit-visible-exact-text`|`fffa5d09`|工作树|Require atomic browser visibility on explicit exact text checks|
|`codex/audit-worker-predispatch-recovery`|`54b4d9ad`|工作树|Reconcile approvals left active before Worker dispatch|
|`codex/audit-worker-predispatch-regression`|`a9a38cae`|工作树|Test recovery from both pre-dispatch authorization windows|
|`codex/audit-worker-publication`|`c0a98cde`|工作树|Test reconnect before and after Worker publication seal|
|`codex/audit-worker-start-settlement`|`219fca8f`|工作树|Exercise automatic scopes in worker service fixtures|
|`codex/automatic-checklist-start-ui`|`767e67e2`|工作树|Expose verified fresh automatic admission in the workbench|
|`codex/automatic-engineering-return`|`1b777a8b`|工作树|Return independently verified checklist blockers to engineering|
|`codex/automatic-login-checklist`|[2a9d7913](https://github.com/Peanora/HANSER/commit/2a9d7913bdbec5a5186d188298bb35a638487253)|主线|fix: release confirmed preview exits and budget interactive output|
|`codex/automatic-settled-recovery`|`e9cae340`|工作树|Continue settled integration failures from verified review evidence|
|`codex/batch-source-audit`|[4695da30](https://github.com/Peanora/HANSER/commit/4695da30795c22f5ffcdaf2287de7298af5075db)|主线|Batch Git blob reads during signed candidate source audits|
|`codex/browser-admission`|[4073882c](https://github.com/Peanora/HANSER/commit/4073882c38ca216ff089ef85d95a45521db893c3)|主线|Reject missing browser dependency before model reservation|
|`codex/browser-auth-diagnostics`|`f709edc6`|游离|fix: correlate native anonymous auth diagnostics in browser acceptance|
|`codex/browser-observation-navigation`|`f28aee8b`|工作树|Cover browser observation recovery and fail-closed boundaries|
|`codex/browser-result-ownership`|`a9cb6c20`|工作树|Reject browser prefixes using unavailable feature results|
|`codex/browser-zero-order-budget`|`8a69e8b9`|工作树|Ground missing sort repair after verified prerequisite drag|
|`codex/candidate-acceptance-gate`|[223ac986](https://github.com/Peanora/HANSER/commit/223ac98685cad78b38373cf081d2ca8d48a4e3a3)|主线|docs: record independent acceptance of candidate review gate|
|`codex/checklist-definition-reference-catalog`|`5df6b890`|工作树|Compile version-local definition evidence selectors for checklist reviews|
|`codex/close-all-evidence`|[f5902361](https://github.com/Peanora/HANSER/commit/f5902361abb2064fee9ed7aefc9f51d8dbf2e1b1)|主线|Renew frozen tests only for a bound source repair after policy changes|
|`codex/close-delivery-loops`|[350853d3](https://github.com/Peanora/HANSER/commit/350853d3a4ec25f79196fe74f831c761a367d4a9)|主线|Run approved data evolution in a persistent Worker|
|`codex/coherent-retry-baseline`|[f164d3ae](https://github.com/Peanora/HANSER/commit/f164d3ae236d42a5b37a32df3d1c1376831b2be6)|主线|Recover an authenticated serial task chain for post-navigation retry|
|`codex/combined-fixture-fix`|[f24f4131](https://github.com/Peanora/HANSER/commit/f24f4131e09ffa6f34c2e1e093f3ea543446413b)|主线|test: synchronize specification shutdown with actual dispatch|
|`codex/compatible-pending`|`577a0f0c`|工作树|Safely settle a terminal Worker from the compatible prior policy|
|`codex/complete-delivery`|[5a9b82a5](https://github.com/Peanora/HANSER/commit/5a9b82a53dc60b8cd5e53cc70ddc16cc77299c91)|主线|Authorize bounded continuation of settled staged checklists|
|`codex/complete-review-history`|[590632da](https://github.com/Peanora/HANSER/commit/590632da9d6d01272205ed77fe65caa80aee0b4b)|主线|Record real delivery, review, and Worker recovery evidence|
|`codex/complete-workbench`|[e734bdee](https://github.com/Peanora/HANSER/commit/e734bdeea2f60e75c80cfd3777e7b2efd3412475)|主线|Give strict staged browser requests exact observable goals|
|`codex/completed-review-signed-lineage`|`0bc9f81b`|工作树|Trace retained reviews to their original signed task completion|
|`codex/confirmed-answer-sources`|[07397598](https://github.com/Peanora/HANSER/commit/073975989210c5d05c774ad856a0714a2f746d55)|主线|fix: bind confirmed question options to specification sources|
|`codex/delivery-proof`|[7b384ea2](https://github.com/Peanora/HANSER/commit/7b384ea2a5b447aacaeb39a0eb886f5dfcc2312a)|主线|Preserve larger complete planned Review histories|
|`codex/diagnose-unobserved-drag`|`c490359e`|工作树|Diagnose incomplete browser drag evidence before retrying|
|`codex/engineering-crud-action-selectors`|`1360ad70`|工作树|Require declared item action controls before browser checklist|
|`codex/engineering-locate-unknown-field`|`e3f6e58b`|工作树|Identify unsupported engineering fields for targeted repair|
|`codex/engineering-plan`|`e99df1b5`|游离|feat: draft requirement-bound engineering contracts|
|`codex/engineering-planning-integration`|`5ae6e183`|游离|Integrate approved-spec engineering proposals into model planning|
|`codex/engineering-planning-integration-fix`|`d669a70f`|游离|fix: bound planning receipt finalization and sanitize storage errors|
|`codex/engineering-query-examples`|`51e27817`|工作树|Specify shared exact query examples in engineering contracts|
|`codex/engineering-responsive-layout`|`e13850e1`|工作树|Reject untestable responsive pages during engineering planning|
|`codex/engineering-stack-compatibility`|`20363ee7`|游离|fix: accept bounded compatible native stack descriptions|
|`codex/engineering-theme-observability`|`d9b37edb`|工作树|Require readable current state for explicit UI theme switching|
|`codex/evidence-channel-clauses`|`a03d88db`|工作树|Route approved document and module evidence to the correct gates|
|`codex/evolution-archive-verification`|`ec876fd3`|工作树|Inspect planned evolution archive metadata without accepting history|
|`codex/evolution-start-intent`|`e10ba54e`|工作树|Fence project work while evolution starts are unverified|
|`codex/execution-foundation`|[05cd2a0e](https://github.com/Peanora/HANSER/commit/05cd2a0e6b5f2866c0362d630559b89c4e476c86)|主线|docs: record independent acceptance of execution foundation|
|`codex/execution-panel`|`5d2cb59c`|工作树|fix: scope pending execution actions to their current context|
|`codex/execution-project-checkpoint`|`300767fa`|游离|fix: revoke stale permissions across execution list batches|
|`codex/execution-provider`|`9fac12b8`|游离|feat: add bounded cancellable coding model adapter|
|`codex/execution-sandbox`|`a3629925`|游离|Preserve module paths for restricted ESM validation|
|`codex/explicit-reference-header`|[9bbfc120](https://github.com/Peanora/HANSER/commit/9bbfc12075ea4336caeca9c8cd7888642825e161)|主线|Trace unreferenced sort listeners to a writable renderer initializer|
|`codex/f05-f06-f07-f10-evidence`|`fa847ef8`|工作树|fix: preserve approved engineering policy when retrying duplicate output|
|`codex/f08-automatic-recovery`|`7b5c3da0`|工作树|fix: observe planning cancellation before dispatch persistence|
|`codex/f08-evolution-observation`|`f6dacdf3`|工作树|fix: surface interrupted evolution development after restart|
|`codex/f08-reserved-worker-recovery`|`79663acf`|工作树|fix: settle undispatched Worker reservations after restart|
|`codex/f09-price-890df01`|`9b85200c`|工作树|fix: retain the unpriced development estimate message|
|`codex/f09-workflow-usage`|`03d1fa61`|游离|feat: report frozen model usage by automatic delivery stage|
|`codex/final-delivery-loops`|[7bb7dd67](https://github.com/Peanora/HANSER/commit/7bb7dd67fc2a7bccf5387ea34b37be2f930b10c0)|主线|Expose staged verification actions in the workbench|
|`codex/final-evidence`|[02bfcdcb](https://github.com/Peanora/HANSER/commit/02bfcdcbecf834655ab4fd057889eda878f21096)|主线|Validate renewed repair definition fields at the HTTP boundary|
|`codex/fix-pr-7-delivery-command`|[50d48928](https://github.com/Peanora/HANSER/commit/50d48928b1cefc8afcff5c4775c6a11c859d163e)|主线|Verify delivery command clipboard and document manifest API|
|`codex/fix-pr-8-question-labels`|[8407e9d2](https://github.com/Peanora/HANSER/commit/8407e9d2fb7f37899647a299a147a1803a2d3d76)|主线|Keep clarification choices outside answer labels|
|`codex/fixed-platform-defaults`|[8afc3132](https://github.com/Peanora/HANSER/commit/8afc31328245df8ef481f17d1e1f972cf3490858)|主线|feat: fix the platform defaults and add guarded project deletion|
|`codex/formal-runtime-recheck`|`b9fead8b`|工作树|fix: budget validated web responses separately from runtime logs|
|`codex/fresh-auto-after-terminal-checklist`|`b619bb9c`|工作树|Admit fresh automatic runs after a settled checklist rejection|
|`codex/full-completion-20261122`|[48ac170c](https://github.com/Peanora/HANSER/commit/48ac170c92aaa70ccd7b0ce7b1b80d5995227fdd)|主线|docs: record final native verification and business handoff|
|`codex/full-goal-browser`|[171aaa6d](https://github.com/Peanora/HANSER/commit/171aaa6d2f1c02dd7b3aed704420d3413cb1b84e)|主线|docs: record visual editing verification and restart limit|
|`codex/full-goal-native-models`|[171aaa6d](https://github.com/Peanora/HANSER/commit/171aaa6d2f1c02dd7b3aed704420d3413cb1b84e)|主线|docs: record visual editing verification and restart limit|
|`codex/generic-verification-contract`|`af514a5d`|游离|fix: reject coerced verification values and revoked final approval|
|`codex/historical-worker-delivery`|`0674853e`|工作树|Model completed Review evidence in retry fixture|
|`codex/homepage-workflow`|[2b22924b](https://github.com/Peanora/HANSER/commit/2b22924bbc04ef02bed15b22fb3e07d299f72316)|主线|feat: put the project workflow on the homepage|
|`codex/http-input-range-proof`|`e8ccfc2c`|工作树|Match source-approved HTTP integer boundary evidence|
|`codex/independent-tests`|`05826b58`|游离|feat: independently test immutable candidate snapshots|
|`codex/keep-interrupted-call-usage`|[e710efce](https://github.com/Peanora/HANSER/commit/e710efce65e30a6b1d5dc8d6a5171f6de9881bdf)|主线|Keep approvals for the unchanged verification policy across local recovery|
|`codex/legacy-evolution-start`|[76cbd49b](https://github.com/Peanora/HANSER/commit/76cbd49b5e5479c1233b8ec7ce492ff453a0536b)|主线|Fence legacy evolution starts without execution evidence|
|`codex/legacy-fixture-stabilization`|[4df6c8d0](https://github.com/Peanora/HANSER/commit/4df6c8d0800390a638f10c7a3d858a2567b5e0b8)|主线|fix: coordinate project decisions before publishing planning approvals|
|`codex/lightweight-acceptance`|`45f3e712`|工作树|Run lightweight acceptance on independent HTTP and Edge groups|
|`codex/lightweight-candidate`|`d902067e`|工作树|Freeze and self-check protected lightweight candidates|
|`codex/lightweight-delivery-mvp`|[e0631bad](https://github.com/Peanora/HANSER/commit/e0631bad499ed9c115890a5cdf8e00b3d6c06636)|主线|Add bounded lightweight development and delivery CLI|
|`codex/lightweight-mvp-report`|`a8f6f414`|工作树|docs: establish lightweight delivery acceptance baseline|
|`codex/metric-display-contract`|`4f2bae38`|工作树|Specify rendered metric formats before composing acceptance checks|
|`codex/model-credential-guard`|`914e0de4`|游离|fix: detect credential escapes without relying on quote alignment|
|`codex/model-response-evidence`|`479c7a8e`|游离|fix: constrain model finish receipts and reject abnormal finishes|
|`codex/module-aware-engineering-policy-compat`|`06c32a7f`|工作树|Preserve exact historical module-aware engineering policies|
|`codex/node-dom-test-diagnosis`|`a61b2eb4`|工作树|Bind upstream repair advice to the last completed integration review|
|`codex/owned-repair-integration`|[8663d36a](https://github.com/Peanora/HANSER/commit/8663d36a413526d50576010ea46fed0cb26e9d40)|主线|docs: define complete historical repair obligations|
|`codex/paid-evolution-close`|[48ac170c](https://github.com/Peanora/HANSER/commit/48ac170c92aaa70ccd7b0ce7b1b80d5995227fdd)|主线|docs: record final native verification and business handoff|
|`codex/planning-approval-ui`|`4335ad80`|游离|fix: allow returning from plan review to specification revision|
|`codex/planning-approvals`|`f8682329`|游离|feat: gate planning on versioned spec and plan approvals|
|`codex/platform-completion`|[56e99c6a](https://github.com/Peanora/HANSER/commit/56e99c6a0ef96ea599e75e58bdeb33bc44da27c4)|主线|fix: select a compatible Node runtime before starting Taskflow|
|`codex/project-code-tools`|`371a9d33`|游离|feat: add bounded multi-file project proposal tools|
|`codex/prs-6-8-local-candidate`|`18434e17`|引用日志|Integrate workbench PRs while retaining specification decisions|
|`codex/prs-6-8-remote-candidate`|`87de2d18`|工作树|Merge branch 'codex/fix-pr-8-question-labels' into codex/prs-6-8-remote-candidate|
|`codex/r12-reservation-review`|`4d1bfe15`|工作树|Port reviewed full-history Review policy to reservation runtime|
|`codex/rebuild-delivery`|[29861e2b](https://github.com/Peanora/HANSER/commit/29861e2bb6616faf92d57be58d8864846fdee724)|主线|Record delivery and independent revalidation on the default Workbench|
|`codex/repair-final-current-fix`|[408064b2](https://github.com/Peanora/HANSER/commit/408064b2abad29e3f9356fad9bbbeac5d1aed939)|主线|fix: pin repair history after final asynchronous guards|
|`codex/replay-authority-9bbfc12`|`8d2b33c2`|工作树|Authorize verified same-plan ancestor source for exact replay|
|`codex/replay-provenance`|[601051d1](https://github.com/Peanora/HANSER/commit/601051d1c8e5ad8c2b3e8ece3b177d7796cf891a)|主线|Audit replayed sources across job directories in one private store|
|`codex/requirement-change-contract`|`7645639a`|游离|fix: preserve planning identities and bind change policy implementation|
|`codex/requirement-clarification`|[dd7c75e2](https://github.com/Peanora/HANSER/commit/dd7c75e23ab00cac2322324efdb738ffb19a1b55)|主线|fix: guide vague requirements through saved clarification and regeneration|
|`codex/reservations-review-history-host`|`74b1161c`|游离|Preserve larger complete planned Review histories|
|`codex/retain-accepted-prefix`|`59e33e45`|工作树|Reuse signed completed serial dependencies on exact development retries|
|`codex/retain-review-history`|`1f9849fd`|工作树|Preserve larger complete planned Review histories|
|`codex/reuse-verified-review-prefix`|`40bf225a`|工作树|Reuse signed task reviews across the verified policy upgrade|
|`codex/review-adapter`|`5c19daa3`|游离|feat: add bounded versioned review model adapter|
|`codex/review-cap-case`|`0147583d`|工作树|Validate renewed repair definition fields at the HTTP boundary|
|`codex/review-noop`|`2b66e0ff`|工作树|Reject exact failed Review sources before repeating acceptance|
|`codex/review-policy-renewal`|`0147583d`|工作树|Validate renewed repair definition fields at the HTTP boundary|
|`codex/review-source-lines`|`bef5d66c`|游离|feat: send numbered source snapshots to project review|
|`codex/runner-verified`|[1ee0b5ae](https://github.com/Peanora/HANSER/commit/1ee0b5aef36a5d5305c5360c94c8d3a715bfdcde)|主线|Verify historical checklist identity across runner policy changes|
|`codex/runtime-response-budget`|`1e52ebc4`|游离|fix: budget validated web responses separately from runtime logs|
|`codex/source-change-integration`|[f17671f4](https://github.com/Peanora/HANSER/commit/f17671f48caffcdf08a702671e2938989986b2be)|主线|fix: reconcile source applications from current reads|
|`codex/source-change-service`|`fe53fee5`|游离|Add checkpointed pending source change publication service|
|`codex/source-changes-panel`|`63b9f331`|工作树|fix: reconcile source applications from current reads|
|`codex/source-path-verification`|[af093b3c](https://github.com/Peanora/HANSER/commit/af093b3c4b7827c2997f8b4e5468caef850b838c)|主线|fix(execution): normalize verified source path spelling|
|`codex/spec-archive-browser-check`|`29f85927`|工作树|Run the approved browser suite against the exact packaged launcher|
|`codex/spec-archive-proof`|`00e564a5`|工作树|Bind delivery runtime evidence to exact archive|
|`codex/spec-checklist-aggregate`|`22d10eb5`|工作树|Compile source-anchored additive checklist repairs|
|`codex/spec-checklist-model-amendments`|`3b42b4b8`|工作树|Propose source-bound append-only stage checklist amendments|
|`codex/spec-checklist-recovery`|`17e65ca0`|工作树|Reuse passed roles when retrying the same review artifact|
|`codex/spec-checklist-shared-anchor`|`83881218`|工作树|Require checklist quotes to anchor every selected requirement|
|`codex/spec-meeting-native-recovery`|`244a1073`|工作树|Bound native Codex meeting dispatch and preserve terminal receipts|
|`codex/spec-settled-checklist-admission`|`a3472092`|工作树|Recognize settled checklist repair failures at automatic admission|
|`codex/spec-stack-delegation`|`c276a7cc`|工作树|Keep delegated stack choice out of runtime acceptance|
|`codex/spec-stage-evidence-index`|`88ba3ea5`|工作树|Index delivery checks against exact source and runtime evidence|
|`codex/specification-checklist-dependency-evidence`|`9755f507`|工作树|Recheck stage reviews that confuse dependency and requirement IDs|
|`codex/specification-complete-observable-evidence`|`3c9d33e7`|工作树|Use complete peer acceptance in specification proposal review|
|`codex/specification-failure-guidance`|[05bead98](https://github.com/Peanora/HANSER/commit/05bead9835d0459eb780a0f48a7c74657870bf98)|主线|fix: explain specification failures and recover saved responses without model calls|
|`codex/specification-model-boundaries`|`61456759`|游离|Bound specification model transport and guard credential responses|
|`codex/specification-usage`|`91d49d3d`|工作树|feat: track private specification receipts and run budgets|
|`codex/strict-verification-wire`|`b59182c6`|工作树|Give strict staged browser requests exact observable goals|
|`codex/systematic-workflow-audit`|`cad57ac2`|工作树|Record three new live minimum deliveries on the owned Edge pin|
|`codex/task-owner-prefix-coverage`|`76e921de`|工作树|Prove inherited browser results in their owning task first|
|`codex/taskflow-audit-native-e2e`|`2899b057`|工作树|Exercise unattended native automatic delivery|
|`codex/taskflow-exact-browser-proof`|`13124a26`|工作树|Require same-task browser transition and persistence proofs|
|`codex/transactional-task-store`|`28c2a341`|游离|feat: add transactional versioned task scheduling store|
|`codex/verification-large-plan-closure`|`f435b42d`|工作树|Focus large HTTP drafts on bounded requirement subsets|
|`codex/verification-model`|`2871e245`|游离|test: cover verification model credential framing with guard v2|
|`codex/verification-output-capacity`|`5328e886`|游离|Allow bounded verification output for large plans|
|`codex/verification-planning-integration`|[fd48003e](https://github.com/Peanora/HANSER/commit/fd48003e82c08f1219f3607c4d96606f67b03f10)|主线|merge: include the pause handoff in the saved candidate|
|`codex/verification-planning-service`|`ef12548d`|游离|Latch receipt violations and validate source generations|
|`codex/verification-plans-panel`|`d51d6eaf`|工作树|feat(ui): add structural verification proposal review panel|
|`codex/verification-product-acceptance`|`558ce6c5`|工作树|Test verification planning through real workbench HTTP and Edge|
|`codex/verification-stage-workbench`|`69ea37ba`|工作树|Expose staged verification actions in the workbench|
|`codex/verified-closure`|[a0217998](https://github.com/Peanora/HANSER/commit/a0217998db6f7e25a0ad73879486413a449936f3)|主线|Focus large HTTP drafts on bounded requirement subsets|
|`codex/visual-task-changes`|[171aaa6d](https://github.com/Peanora/HANSER/commit/171aaa6d2f1c02dd7b3aed704420d3413cb1b84e)|主线|docs: record visual editing verification and restart limit|
|`codex/web-acceptance-profile`|`66728d62`|游离|fix: verify SQLite object kinds and cancel observers after admission|
|`codex/web-admission-clock`|`af5ee2c9`|游离|test: control the recheck admission deadline at inspector entry|
|`codex/web-browser-validation`|`79f4d61d`|游离|fix: require normal browser runtime shutdown evidence|
|`codex/web-candidate-recheck`|`254be251`|游离|feat: recheck frozen model web candidates without recoding|
|`codex/web-delivery-verification`|`5522f430`|游离|fix: preserve archive BOM bytes and bound preparation deadlines|
|`codex/web-execution-integration`|[23650670](https://github.com/Peanora/HANSER/commit/23650670e2bb4775273abe54069b22683d0df515)|主线|test: bound native test concurrency and retain uncertain cleanup evidence|
|`codex/web-execution-service`|`dc4c5ac7`|游离|fix: retain sanitized check expectations and observations|
|`codex/web-owned-recheck-integration`|[a18f2f98](https://github.com/Peanora/HANSER/commit/a18f2f98037d188a4d82ef7db1a12b3071ed9016)|主线|docs: describe bounded specification model contract|
|`codex/web-owned-recheck-service`|`322ac688`|游离|fix: bound recheck admission and retain canonical blocking findings|
|`codex/web-owned-repair-service`|`ef1d153b`|工作树|fix(execution): retain all known source repair obligations|
|`codex/web-project-delivery`|`5ae8e541`|游离|fix: scan credential literals across all common quote forms|
|`codex/web-project-executor`|`a84d8bd3`|游离|fix: require normal browser runtime shutdown evidence|
|`codex/web-recheck-context`|`c16e259d`|游离|feat: recheck owned web candidates with exact planning context|
|`codex/web-repair-seed`|`f6684e31`|游离|feat: seed web repairs from admitted source and blocking issues|
|`codex/web-runtime`|`43c339e2`|游离|fix: honor cancellation at web runtime startup boundary|
|`codex/windows-controlled-git-long-paths`|[76cbd49b](https://github.com/Peanora/HANSER/commit/76cbd49b5e5479c1233b8ec7ce492ff453a0536b)|主线|Fence legacy evolution starts without execution evidence|
|`codex/worker-owned-repair`|`8307422f`|工作树|feat: recover same-version source repairs in a persistent Worker|
|`codex/workflow-architecture-v2`|`c00af98f`|工作树|Validate route outcomes and recover the original engineering checkpoint|
|`codex/workspace-ui`|[62200b9a](https://github.com/Peanora/HANSER/commit/62200b9a93d03a2f4f1ab20fb6219cc722010348)|主线|feat(sandbox): port macOS Seatbelt isolation from PR #12 to modular lib/runtime|
|`docs/a-integration-plan`|[8beb66cc](https://github.com/Peanora/HANSER/commit/8beb66cc7e794a29f631d24bc695ad6e53ca01bd)|主线|docs(team): add sandwich integration plan and initial integration log (Role A)|
|`feat/a-coder-refactor-and-selfcheck`|[b48bcfb2](https://github.com/Peanora/HANSER/commit/b48bcfb258d21cfff4a85ad06c3b5c2120ae8125)|主线|refactor(coder,workflow): split coder/workflow-engine &lt;=150-line functions and fix skipped test ok flag (A6)|
|`feat/a-contracts-and-frontend-split`|[1c2499f9](https://github.com/Peanora/HANSER/commit/1c2499f965df9d07a1ad6e2f9e45a2bef8417369)|主线|refactor(contracts,studio): align shared contracts and split TaskDagView & studio.css (A7)|
|`feat/a-delivery-refactor`|[dce68834](https://github.com/Peanora/HANSER/commit/dce6883417f1fd3343b726643c6d2286a3e0cacb)|主线|refactor(delivery): extract DeliveryContext and pipeline node handlers (A1)|
|`feat/a-fix-sqlite-ebusy`|[eee668c0](https://github.com/Peanora/HANSER/commit/eee668c05de5b96ca5181759baefb0983a1f3316)|主线|fix(delivery): drain in-flight persist writes on shutdown to prevent SQLite EBUSY (A5)|
|`feat/a-split-delivery-service`|[ef2550e1](https://github.com/Peanora/HANSER/commit/ef2550e13a286238ed276813bed877b3d0f95a0e)|主线|refactor(delivery): split delivery/service.mjs into modular &lt;=400-line handlers (A3)|
|`feat/a-workflow-driven-delivery`|[8982971e](https://github.com/Peanora/HANSER/commit/8982971eed1a5583c2869beddf12f21e1dda5087)|主线|feat(workflow): drive greenfield and brownfield via shared topological DAG scheduler (A2)|
|`main`|[d752709e](https://github.com/Peanora/HANSER/commit/d752709e52a1dc7288a9790bcfd408bf3373f6df)|主线|fix(a1-a7): resolve B review findings for lint, A2 cross-phase validation, A7 races, and integration log|

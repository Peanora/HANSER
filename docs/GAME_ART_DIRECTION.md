# HANSER 游戏美术参考库

**从玩法选择参考。** 例如水彩塔防先看单位和背景怎样分离，再看预警能否穿过战斗特效。把能看见的差异写进规格，保留一次同镜头复验。项目内的[美术指导 Skill](../skills/hanser-game-art-direction/SKILL.md)可供人工或兼容的 Agent 阅读。实际运行由[美术规则模块](../lib/agentic/spec/game-art-direction.mjs)执行，不依赖电脑上安装的 Skill。

## 推荐先读的公开 Skill

| 来源 | 最适合学习的部分 | 在 HANSER 里的用法 |
|---|---|---|
| [SummerEngine · art-direction](https://github.com/SummerEngine/summer/blob/main/library/skills/art-direction/SKILL.md) | 把情绪、色板、光照和禁忌合成一份设定集 | 共用方向和约束，Godot 的操作不照搬到 Unity。文件标有 MIT |
| [gamedev-skills · create-game-assets](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/main/skills/disciplines/create-game-assets/SKILL.md) | 代表样图、同族资产、游戏尺寸验收 | 优先验证一个代表场景，再扩大制作。[仓库许可](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/main/LICENSE)为 Apache-2.0 |
| [openaigames · game-art-direction](https://github.com/openaigames/OpenAIGamesDesigner/blob/main/skills/game-art-direction/SKILL.md) | 中文的图板、色板、资产来源和变更记录 | 学习如何把体验目标写成资产要求。[社区仓库](https://github.com/openaigames/OpenAIGamesDesigner)标注 MIT |
| [OpenAI · sprite-pipeline](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/sprite-pipeline/SKILL.md) | 固定代表帧、整条动画与统一锚点 | 用于 2D 角色评审。此处仅链接，不含脚本 |
| [美图 · meitu-game-2d-assets](https://github.com/meitu/meitu-skills/blob/main/skills/meitu-game-2d-assets/SKILL.md) | 区分换风格、改主体、可读性和拆帧需求 | 先判定问题类型，避免每次推翻整套美术。[仓库](https://github.com/meitu/meitu-skills)标注 MIT，服务未接入 |
| [dsh-game-art-guide](https://github.com/yuntaojinghong/dsh-game-art-guide) | 十类风格和中文排版的速查样例 | 适合发散方向，不把类型和风格绑死。仅作阅读参考 |

## 游戏制作经验与公开参考库

| 想解决的问题 | 去哪里看 | 记录一次可以复核的观察 |
|---|---|---|
| 敌我混在一起 | [Valve 角色美术指南](https://help.steampowered.com/en/faqs/view/0688-7692-4D5A-1935) | 把单位缩到游戏大小，转灰阶，核对脸、武器与朝向还能否识别 |
| 技能遮住判定 | [Riot 视觉特效教程](https://www.riotgames.com/en/artedu/visual-effects) | 对照预警、命中、余波三帧，检查玩家还能否辨别躲避时机和安全区 |
| 走进场景容易迷路 | [Level Design Reference Database](https://level-design.org/?page_id=1769) | 找相近镜头的入口和转角，记录引导线、遮挡、远景地标位置 |
| 画面亮了却没有层次 | [The Level Design Book · Lighting](https://book.leveldesignbook.com/process/lighting) | 分开看环境光、局部照明和后处理，各自如何改变主体轮廓 |
| HUD 像后台表单 | [Interface In Game](https://interfaceingame.com/) | 比较同种操作的界面与视频，记录哪些提示只在需要时出现 |
| 像素画配色散乱 | [Lospec Palette List](https://lospec.com/palette-list) | 选两种限定色数的色板用于同一小图，比较相邻明度与危险状态 |
| 缺真实表面和环境光 | [Poly Haven 许可说明](https://polyhaven.com/license) | 资产本体标注 CC0，网站内容和 API 另有条件。记录使用的资产页和导入设置 |

本库收录来源链接和自行编写的观察方法。公开可读不等于可打包分发。没有批量抓取图片、镜像他人 Skill 或调用第三方美术服务。引入具体文件前另核对该文件的适用许可。

## 实例与反例

看[V2.2 雨夜驾驶历史截图](showcase/V2.2/scene.jpg)。近处的白色雨线横穿车身，路面亮度大面积接近，车尾细节很暗。可以优先缩小近处雨线，给车尾增加局部反光，再检查同一机位、同一时间和同一车速下能否同时看清车辆与弯道。这里只分析了一张历史画面，动态效果和修改结果还没有验证。

| 需求 | 需要保留的区别 | 复验时要看 |
|---|---|---|
| 水彩森林塔防 | 林地和路径保留柔边，部署点与单位使用清晰轮廓 | 满编时敌人是否仍与树冠分离 |
| 手绘农场经营 | 用株形和高度表示生长阶段 | 缩小画面后能否认出可收获作物 |
| 老上海街区驾驶 | 用里弄铺地、石库门和木百叶区分街段 | 远景地标能否指路，避免误配现代车辆包 |

新增经验时提供触发条件、失败画面、具体改法、同条件结果和例外。当前十条记录按关键词检索，每次最多注入六条。编辑规则模块并添加正反两类测试才会改变运行逻辑，本文本不会自动训练模型。

## 怎么在工作台使用

1. 正常创建游戏需求，例如“用 Unity 做一个森林塔防游戏，重点是满编时仍能看清敌人和部署区”。新作尚未确定画风时，规格阶段要求模型提出三套同机位构图和色板，选一套写明理由。若已有画风，写清“沿用已有水彩画风与配色”，直接沿用。
2. 在规格节点的“表现层与交互规格”查看视线顺序、色板、参考与学习点。模型提供了多套提案才会出现折叠区。提案供比较，当前没有点选回写或自动生成三张概念图。要固定方向，可把选中的方向和保留项明确写入需求。
3. 资产管线运行时检查 art-asset-manifest.json 的 artDirection、nativeImageGenCount、reusedCount、proceduralFallbackCount 和 missingCount。外部已挂载素材与最小原型保留原跳过逻辑。
4. 评审按选中方向和截图核对。只有实际提供且能读取的参考才可声称已对图检查，动作需要额外的动作序列。美术指导复用现有规格与评审调用，未另加付费模型轮次。

### 示例字段

下列片段放在已有 presentationSpec 内。保留原来的交互、场景和证据字段。例中的 M1 场景标识须替换为项目已有的标识。

```json
{
  "visualSystem": {
    "direction": "晨雾水彩，亮色弯道衬出深色单位",
    "hierarchy": "弯道敌人、可部署树桩、林冠",
    "tokens": {
      "palette": { "林冠": "#334E45", "小径": "#E7D3A8", "预警": "#C84C33" }
    },
    "references": [],
    "consistencyRules": ["背景柔边，部署单位保留硬边"]
  },
  "renderingAndAssetIdiom": {
    "assets": [{
      "id": "cone",
      "sourceRef": "generate:icon",
      "intendedUse": "松果种子",
      "preserve": ["三瓣轮廓"],
      "allowedTransforms": ["等比缩小"],
      "verificationScenarioId": "M1-plant"
    }]
  }
}
```

可选的 tokens.concepts 是最多展示三项的数组，单项包含 name、brief、palette 色值数组。生图只取已选色彩与约束。显式清单优先，其次使用 generate:icon 或 generate:surface，最后才用题材默认项。新制项只接受英文字母开头的短标识，使用项目规定目录和 game_ 前缀，每批至多八项。使用外部路径作参考不会授予写入权限。

### 离线复验

在项目根目录运行 `node --test tests/game-art-direction.test.mjs`。用例覆盖了四类题材、已定风格、参考信息传递、备选隔离、缺图处理和资产路径范围，未使用真实生图、Unity 实机或人工画质评分。

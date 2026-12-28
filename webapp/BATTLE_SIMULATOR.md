# Battle Simulator: research notes and implementation plan

**Working copy.** Everything here was learned from the game client (Last Asylum: Plague, Android 1.0.114, Unity 2022.3.62f1,
IL2CPP + xLua) on 2026-11-17. This file is meant to grow: correct it, never silently delete a finding; move a statement
between the confidence levels below when it gets verified or refuted, and add a line to the changelog (section 12).

**Status:** research only. No simulator code exists. Nothing in `webapp/` uses any of this yet. Building it needs the
owner's approval (see CLAUDE.md, "Scope Discipline").

## 0. Conventions

| Tag     | Meaning                                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------------------- |
| **[V]** | Verified: read directly in decompiled client code or in a decoded data table. File reference given.               |
| **[I]** | Inferred: strong circumstantial evidence (names, shapes, matching constants), not proven. The evidence is stated. |
| **[?]** | Unknown / not yet found. Listed again in section 10 with how it could be resolved.                                |

**File references.** The extracted client files are _not_ in this repository (copyright, size, and they are the game's
files). References use the game's own identifiers so they can be found again after re-extraction (section 2):

- **Table `X`**: a data table in the bundle `GameData/basedb_F/basedata_jit` (numbers; 858 tables) with its English text
  layer in `GameData/basedb_F/en` (names and descriptions, 286 tables) and `GameData/language_F/{en,de,...}` (UI strings,
  CSV).
- **Lua `dir/File.lua`**: a decompiled script. `dir` is the asset bundle's file name without the `luascript_` prefix and
  `.assetbundles` (e.g. `abyssempire` = bundle `luascript_abyssempire`, `gameplay_rptrpg_report_action` =
  `luascript_gameplay_rptrpg_report_action`). Where the script's own `require("...")` path is known it is given too
  (e.g. `AbyssEmpire.Battle.SLGBattle.Processes.CreateFormationEntities`). Files named `__Name.lua` are generated
  config tables, not logic.
- **Metadata**: `il2cpp/Metadata/global-metadata.dat` (plain, not yet dumped with Il2CppDumper).

## 1. TL;DR

1. The client contains real battle code and a large part of the numbers. They are readable (section 2): data tables and
   Lua scripts are XOR-obfuscated with a fixed key and then plain Lua 5.4 bytecode. **[V]**
2. There are **two different kinds of battle code in the client**, and they are not the same thing: **[V]**
    - a **report player** (the SLG hero fights seen on the world map / arena / expeditions, and the `RptRPG` player): the
      server computes the fight, the client only replays it. The client has **no damage formula for these**;
    - a **client-side simulation** (the "Roller" battle, `HitHandler`): a complete damage formula with attack, defence,
      crit, resistances (section 5.1). It is used by a mode that is not yet identified (probably PvE).
3. The `Formula` table holds 73 named expressions, among them what look like the **server-side** damage formulas
   (`RPGDamage` 50004, `RPGDotDamage` 50007, `RPGCamp`, `RPGCritic`, `RPGSolider`, ...) and a "force ratio ^ 1.35"
   family (2001xx) that probably computes PvP casualties (section 5.2). Their argument meaning (`n1..nN`) is **not**
   known. **[V]** for the text, **[I]**/**[?]** for the meaning.
4. Soldiers are four numbers each (HP, ATK, DEF, morale) per tier, multiplied by the player's bonuses, and a hero leads
   a "troop capacity" of them. In the replay they are only a **visual layer** whose survivors follow the **HP
   percentage** of the whole side (section 6). How soldier stats enter the server's damage formula is **[?]**.
5. The battle report of a world-map attack (e.g. `327076452806426751`) lives on the server only. It is fetched by
   `battleId` when opened and never written to disk. **[V]**
6. The only way to pin the server formula down is to **fit it against real battle reports** (section 9), with the
   formulas from sections 5.1 and 5.2 as candidates. We need reports with fully known inputs on both sides (section 11).

## 2. How the data was extracted (reproducible)

### 2.1 Where the files are

- Package `com.phs.global`. Emulator: BlueStacks (ADB at `127.0.0.1:5555`, `HD-Adb.exe` from the BlueStacks folder). No
  root (`su` missing), but `/sdcard/Android/data/com.phs.global/files/` is readable by the ADB shell user. **[V]**
- `files/ABAsset/<n>/<name>.assetbundles`: Unity asset bundles (UnityFS 2022.3.62f1, header **not** encrypted). `<n>` is a
  numeric folder; only bundles the game has already downloaded exist locally (183 of the 404 `LuaScript/*` bundles listed
  in `Version.txt`). **[V]**
- `files/ABAsset/Version.txt`: JSON index of every bundle (`abList`: `pathName`, `fileName`, `md5`, `size`; `notABList`;
  `languageList`; 5,990 bundles). The `fileName` is the lowercase `pathName` with `/` replaced by `_`
  (`GameData/basedb_F/basedata_jit` -> `gamedata_basedb_f_basedata_jit.assetbundles`). **[V]**
- `files/il2cpp/Metadata/global-metadata.dat`: standard IL2CPP metadata (magic `AF 1B B1 FA`, version 31), **not**
  encrypted. **[V]** Use it with Il2CppDumper (needs `libil2cpp.so` from `split_config.arm64_v8a.apk`): not done yet.
- Not on disk: battle reports, anything from the server. **[V]** (searched the whole readable folder for the report id as
  decimal text, as little/big-endian 64-bit and as a protobuf varint: no hit).

### 2.2 Steps

1. `adb pull` the bundles (Git Bash needs `MSYS_NO_PATHCONV=1` for `/sdcard/...` paths; the old `HD-Adb.exe` has no
   `pull -q`, redirect its progress output).
2. Open each bundle with **UnityPy** (Python 3.12 venv, `pip install UnityPy`). The payloads are `TextAsset` objects whose
   `m_Name` is the table / script name.
3. **Plain layers** (no further step): `language_F/*` (CSV `KEY,<lang>`), `basedb_F/<lang>` (Lua tables, text only).
4. **Obfuscated layers** (`basedata_jit` and every `LuaScript/*` bundle): the bytes are **XORed with the repeating ASCII key
   `eyugame_lua_zombiesrpg`** (22 bytes, starting at byte 0). Result: **Lua 5.4 bytecode** (`1B 4C 75 61 54 00 19 93 0D 0A
1A 0A 04 08 08 78 56 ...`). The chunk name embedded in the bytecode is the developers' build path
   (`.../MiddleAges_Release_android/tools/basedataopi_new/<Table>.txt` for data). All 858 data tables and all 5,833 pulled
   scripts decrypt to a valid header. **[V]**
5. **Data tables**: run the bytecode in a real Lua **5.4** (Python `lupa.lua54`; the default `lupa` build is Lua 5.5 and
   rejects the chunks with "version mismatch") with a minimal environment (`pairs`, `ipairs`, `next`, `type`, `tostring`,
   `tonumber`, `select`, `setmetatable`, `getmetatable`, `rawget`, `rawset`, `math`, `string`, `table`, `error`, `assert`,
   `pcall`; no `os` / `io`). The chunk returns
   `{ isNeedTransform, first, data = { [id] = row }, key, excelName, len }`. **Each row has a metatable whose `__index` is
   a default row; omitted fields come from it.** An export must merge the defaults (reading only raw keys drops them: e.g.
   `FightUnitSpecial` row 10232 has no `hp` of its own, effective `hp = 500, defence = 100`). `excelName` is the
   designers' Chinese sheet name. **[V]**
6. **Scripts**: decompile the bytecode with **unluac** (SourceForge `unluac_2025_12_23.jar`, needs Java; portable JRE 21
   works). Output is clean readable Lua; about 5,550 of 5,833 files have content, 31 are empty. Run the decompiler in a
   foreground `xargs -P 12` loop (a background run died early). **[V]**

### 2.3 What is still missing from the files

- The core Roller / ECS bundles (`LuaScript/Eyu/Battle/Roller`, `BattleExtends/Roller/{Action,ECS,Effect,Events,Process}`)
  and `LuaScript/GamePlay/Hotels` are listed in `Version.txt` but not downloaded on the emulator. The game downloads
  bundles on demand; entering the matching modes in-game may fetch them. **[?]**
- Native (C#) code: `BattleCalcHelper` only has geometry helpers (`EulerDotV`, `LookRotationDotV`); no damage maths was
  found in the metadata identifiers. **[V]** (searched identifier-like strings for damage / calc / formula / restrain
  patterns).

## 3. Battle systems in the client

| #   | System                                                                                                                            | Where                                                                                                                                                                                  | Authority                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A   | **SLG hero battle replay**: world-map / arena / expedition fights, battle-report viewer                                           | Lua `abyssempire/SLGBattleManager.lua`, `SLGBattleStart.lua`, `SLGBattleCut.lua`, `SLGBattleFormation.lua`, `SLGBattleSettle.lua`; `eyu_logic_datas_eyuslgbattle/EyuSlgBattleData.lua` | **Server**: heroes only get HP, hits come from the report **[V]**                                                            |
| B   | **Roller battle**: real-time simulation with an ECS world (attributes, bullets, monsters, soldiers boxes)                         | Lua `abyssempire/HitHandler.lua` (+ `BulletSystem`, `DeadSystem`, `SkillHandler`, `BenefitHandler`, `__RollerBenefit.lua` config)                                                      | **Client** (full formula) **[V]**; which game mode uses it **[?]** (monsters, "to monster" attributes: probably PvE **[I]**) |
| C   | **RptRPG report player**: plays `Report*Action` records with the `Skill` table (move, attack, effect, drone attack, state dto)    | Lua `gameplay_rptrpg*` (`ReportManager`, `ReportAttackAction`, `ReportEffectAction`, `ReportMoveAction`, `ReportDroneAttackAction`, `DefendComponent`, `AttackComponent`, `FSMState*`) | **Server**: damage / crit / hp come from the report **[V]**                                                                  |
| D   | AFK ("hang-up") battle config: pairs formula ids with ids 990101.. (`{50004, 990101}`, `{50006, 990102}`, `{50011, 990103}`, ...) | Lua `abyssempire/__AFKBattleAgent.lua`, `__AFKBattleConstant.lua`                                                                                                                      | **[?]**                                                                                                                      |
| E   | `MapRpg` (map RPG manager; uses `math.random` to pick enemies)                                                                    | Lua `gameplay_maprpg_rpgmanager/MapRpg.lua` (619 lines, not read)                                                                                                                      | **[?]**                                                                                                                      |

Which system a world-map attack by another player uses: the replay (A or C). **[I]** The `SLGBattleManager` entry points are
`ViewMailBattle(reportId)` / `ViewReportBattle(reportId)` -> `MessageSend_mail.GetReportInfoC2S({battleId = reportId})`.
**[V]**

### 3.1 Report (replay) data model, as far as seen

- Messages: `GetReportInfoC2S{ battleId }`, `AEArenaBattleC2S/S2C`, `AEArenaSlgBattleReportS2C`,
  `AEArenaSlgBattleReportNewS2C`, `HonourExpeditionBattleS2C`, `MonsterBattleS2C`, `RobEscortCartS2C`,
  `RadarMonikaBattleS2C`, `SeasonVisitorBattleS2C`, ... (Lua `abyssempire/SLGBattleFormation.lua`, `ability/LuaEventType.lua`).
  **[V]**
- Report detail (`Arena3v3SLGStatisticsParam.lua`): `battleReportDetail[roundIndex].rivalsDetail[1].attackSideInfo /
defendSideInfo`, each with `playerSideInfo`; a fight can have several rounds (3v3 arena). **[V]**
- Unit (`EntityInfo.lua`): `battleReportUnit` with `unitId`, `hero` (hero base id), `uav` (drone / mecha), `allHp`,
  `initHp`, agent id, slot id, camp. **[V]**
- Hit targets (`SLGBattleCut.lua`): `targets[i] = { unitId, hp, initHp }`; the replay applies them, it does not compute
  them. The editor-only check `CheckRecordDamage` (inside `IsEditor()`) compares the animation's accumulated hits with
  `initHp - hp` and logs "damage overflow" / "missing damage" if they differ by more than 5. **[V]**
- Rpt report actions (`ReportAttackAction.lua`): `info.sId` (skill id), `info.fuId` (attacker), `info.targets[] = { tId, da
(damage), tHp, tmh (max hp) }`, `ebAction` / `eaAction` (effects before / after), `isCrit` flows into
  `DefendComponent:OnReportAttack(skill, damage, isCrit)`; `ReportEffectAction` carries `skillEffectId`, `stateId`,
  `hpChanges`. **[V]**
- Client caches: `ChampionDuelInfoData` keeps the 20 newest reports in memory (LRU). **[V]**

### 3.2 SLG replay set-up (`SLGBattleStart`)

Require path `AbyssEmpire.Battle.SLGBattle...`; Lua `abyssempire/SLGBattleStart.lua`. **[V]**

1. Heroes and drones (`uav` units) get an entity per slot (1..5 per side). Each gets exactly two attributes:
   `HP = FULL_HP = reportUnit.initHp`. **There is no ATK or DEF on SLG replay entities.**
2. A side's totals are `totalHp[camp] += battleReportUnit.allHp` and `curHp[camp] += battleReportUnit.initHp`.
3. Soldier **slots** are the slots after the "mecha slot" (`GetMechaSlot()`) in `mapInfo.campSlots[camp].slots`. The
   side's soldier groups (`campSoldierInfos[camp]` = list of `{ entityId, count, level }`) are spread over the slots:
   sort by `count` descending; every group except the largest gets `slotCount = max(1, floor(count / total * slotTotal))`;
   the largest gets the remainder; then assign slots in order of `level` descending.
4. Deaths (`SoldierDeadHandler:OnHit(camp, damage)`): `campCurHp = max(campCurHp - damage, 0)`; the soldier slots with index
   `>= floor(campCurHp / campInitHp * slotTotal) + 1 + mechaSlot` die. So **visible soldier survivors = the HP percentage
   of the side**. **[V]**

    Consequence: the report's hero HP (`allHp`, `initHp`) is probably the **combined pool of heroes and soldiers** of that
    slot, or the replay would not be able to show soldier deaths from it. **[I]** (what `allHp` contains is **[?]**).

## 4. Stat model

### 4.1 Benefits: the universal stat unit **[V]**

Almost every stat source (hero level, hero star, soldier tier, tech, VIP, buildings, workers, drone, gear, ...) is a list
of **benefits** `{ Type, Value, Source }`. `Type` indexes table `DefineBenefit` (346 rows; Appendix C lists the combat
ones with English names), `paramType` is `2` for a flat value and `1` for a percent / fraction (0.05 = 5 %), `Source`
says which system produced it (701 hero level, 702 hero star, 801 soldier tier, ...; other values unmapped **[?]**).
`DefineBenefit.powerFactor` is the weight used in the **power ("ability")** display value, not in combat.

Names that matter (all in Appendix C):

- Flat: `10002` Hero HP, `10003` Hero ATK, `10004` Hero DEF, `10001` CMD, `10093..10096` Soldier base HP / ATK / DEF /
  Morale.
- Percent: `10005..10007` Hero HP / ATK / DEF ↑, class-specific `10008..10016` (Ranger / Warlock / Warrior),
  `10017..10022` DMG dealt (all / physical / energy / per class), `10023..10025` DMG taken ↓, `10026..10027` vs monsters,
  `10028` DMG dealt when countering ↑, `10029` DMG taken when countered ↓, `10030..10033` crit rate / crit damage and
  their "taken" counterparts, `10035..10040` resistance and reduction, `10097..10100` Soldier HP / ATK / DEF / Morale ↑,
  `10107` Enemy troop death rate ↑ in PvP, `10108` Soldier fatality rate ↓ in PvP, plus context-specific copies (PvP
  attacker / defender `10047..10052`, per squad 1-4 for city attack / defence `10053..10092`, trade caravans).

The mapping from these benefit ids to the Roller's attribute enum (`EAttributeType`, section 5.1) is done by
`BenefitHandler` / `__RollerBenefit.lua`, not yet read. **[?]**

### 4.2 Heroes **[V]** (values) / **[?]** (combination)

- `HeroInfo` (317 heroes). Relevant fields: `campType`, `armyType`, `quality`, `maxLevel` (150), `levelTemplate`,
  `starTemplate`, `skillTemplate`, `skill_count`, `levelRatio` / `starRatio` (lists of `{Type 10201..10203, Value}`),
  `attackCd`, `attackRadius`, `rpgAttackRadius`, `moveSpeed`, `initCd`, `rollerId`, `gunsId`, plus art / voice ids.
- **`campType` = faction: 1 Ranger, 2 Warlock, 3 Warrior. `armyType` = role: 1 tank, 2 carry, 3 support.** Verified by
  matching 64 hero names against `data/pack_data.json` (`faction`, `class`): every matched hero fits; the few "mismatches"
  come from names that exist twice. **[V]** (`ERPGCamp = { Union = 1, Natural = 2, Tribe = 3 }` in Lua
  `gameplay_common/EnumDefine.lua` is the same 1/2/3 axis under other names **[I]**.)
- `HeroLevel` (300 rows = probably 2 types x 150 levels) gives per level `attr = [{10001 CMD}, {10002 HP}, {10003 ATK},
{10004 DEF}]`, Source 701, plus a `type` (how it maps to `HeroInfo.levelTemplate` is **[?]**). Example (a `type` 2 row,
  level 98): HP 687,282.9, ATK 4,909.2, DEF 4,909.2, CMD 246.
- `HeroStar` (102 rows) gives per star `attr = [{10002 HP}, {10003 ATK}, {10004 DEF}]`, Source 702, plus `type`, `star`,
  `wholeStar` and the shard `cost`. Examples (`type` 2 rows): star 14 (wholeStar 2): HP 88,539.4, ATK/DEF 634.4; star 24
  (wholeStar 4): HP 169,487.8, ATK/DEF 1,212.7. Hero 133002 has `starTemplate` 1 while these sample rows are `type` 2, so
  the template-to-type mapping needs checking **[?]**.
- Per-hero growth coefficients `10201..10203` (Hero HP / ATK / DEF Growth Coefficient) in `levelRatio` / `starRatio`:
  e.g. hero 133002: 0.58 / 1.49 / 0.91 (ATK heavy: a carry). How they multiply the template tables is **[?]**: the
  decompiled `TeamPowerCalculator.getHeroBenefit` is defined twice in the file; the **last** definition (the one in
  effect) simply sums `HeroLevel[...].levelBenefit` and `HeroStarPair[starTemplate][star].starBenefit` by classify; the
  first (dead) definition multiplied by `heroConfig.base_php|patk|pdef / 10000`. The Lua-side `Config.*` wrappers rename
  fields (`attr` -> `levelBenefit` / `starBenefit`), so the real combination is probably done in the config layer. **[?]**
- Hero awakening (`HeroAwakenLevel`, `HeroAwakenBreak`), unique weapon (`HeroUniqueEquipment`, `...Smelt`), gear
  (`EquipmentBase`, `EquipmentStrengthen`, `EquipmentPromotion`), drone (`Uav*`) and lord specialty (`LordJobSkill*`) all
  contribute benefits; none is mapped to the stat pipeline yet. **[?]**

### 4.3 Soldiers **[V]**

- Table `SoldierAttr` (31 rows). The real troops are ids **1001-1010 = tier 1-10, `type` 1**. Appendix B lists all
  numbers. Per soldier: HP, ATK, DEF, morale (benefit types 10093 / 10094 / 10095 / 10096, Source 801), `load` (resource
  carry), `unLockCampLevel`, `soldierCostTime`, `hospitalCostTime`, `recruit` / `cure` costs, `ability`.
  Rows 8001-8010 / 9001-9010 (`type` 5, "Economy" in `SoldierType`) repeat the tier values; the odd row 2010 has morale
  9.375. Their purpose is **[?]**.
- Tier 1: 116 HP / 0.3 ATK / 0.3 DEF / 205 morale; tier 8: 5,409 / 13 / 13 / 425; tier 10: 8,380 / 20 / 20 / 600. HP
  grows about 72x from tier 1 to 10, ATK / DEF about 67x, morale 2.9x.
- **Effective soldier stat** (Lua `logic/BenefitData.lua`, `GetSoldierBenefitValue`):
  `value = (base + flat) * (1 + percent)` where `flat` is the player's total of benefit 10093..10096 and `percent` the
  total of 10097..10100. Display rounds to 0.1 (`TakeOneDecimalPlace`), unless `exact`. **[V]**
  (The flat soldier benefits `10093..` are **also** the table's base values with Source 801; whether the player's own
  flat bonus is added on top, as the code reads, is **[I]**.)
- **Hero troop capacity**: `soldierCapacity = floor(heroObject:GetServerTroopCapacity())` (Lua
  `abyssempire/FormationUtils.lua`; `formationHero:GetMaxSoldierCount()` in `MultiFormationEditParam.lua`). The value
  comes **from the server**; the formula for capacity (level / star / barracks / bonuses) is **[?]**. A squad's
  soldier total is the sum of its heroes' capacities.
- `SoldierType`: 1 Warrior icon, 5 Economy. `ArmyTypeAttr`: id 1 `attackType 1, attackCd 1350, moveCd 1500,
maxAttackDistance 1`; id 5 `attackType 0, attackCd 2000, moveCd 1500, maxAttackDistance 0`. How `type` / army type relate
  to hero `armyType` (role) is **[?]**.
- `SoldierPvpShow` (6 rows), `SlgArmyAttr` (2,672 rows, enemy / NPC army stats), `SlgMonsterAttr` (5,061), `SlgMonsterInfo`
  (1,333; `recAbility` = recommended power) describe monster armies. **[V]** exists, **[?]** content.

### 4.4 Power ("ability") **[V]**

Display-only, but **it is a verified, deterministic formula the game shows on screen**, so it is a free test oracle for any
stat assembly we write (Lua `abyssempire/TeamPowerCalculator.lua`, `FormationUtils.lua`):

- `power(benefits) = sum(DefineBenefit[type].powerFactor * value)`. Flat weights: HP 0.15, ATK 12.5, DEF 7.
  Percent weights are huge because the value is a fraction (see Appendix C / D `fighter_ability_*`).
- soldier power (one soldier) = `ceil(sum of effective HP/ATK/DEF * weight)` (`GetSingleSoldierAbility`); team soldier
  power = `floor(sum(count * single))` (`calculateSoldierPower`).
- hero power (`calculateHeroPower`) = power of the passed-in "slg army attr benefit" + power of the hero's level and star
  benefits (classify HERO) + for each unlocked skill slot the skill's `power` expression with `n1 = 1`
  (`HeroSkillBase[...].power`), floored.
- team power = hero powers + `floor(soldier powers)`.

### 4.5 Counter triangle **[V]** (values) / **[I]** (that the keys are factions) / **[?]** (use)

`SoldierRestraint` (6 rows, defaults merged): `(srcType -> targetType) factor`. The keys 1-3 are read as the hero faction
(`SoldierType` only has ids 1 and 5, so they cannot be soldier types; section 4.2 gives the faction numbering):

| src (faction) | target    | factor  |
| ------------- | --------- | ------- |
| 1 Ranger      | 3 Warrior | **1.5** |
| 3 Warrior     | 2 Warlock | **1.5** |
| 2 Warlock     | 1 Ranger  | **1.5** |
| 1 Ranger      | 2 Warlock | 0.7     |
| 2 Warlock     | 3 Warrior | 0.7     |
| 3 Warrior     | 1 Ranger  | 0.7     |

So **Ranger > Warrior > Warlock > Ranger**; the countering side gets x1.5, the countered x0.7. Same faction: no entry
(neutral). The related benefits are `10028` / `10029` ("DMG dealt when countering ↑" / "DMG taken when countered ↓") and
the formula `50001` (`RPGCamp`, section 5.2). How the factor enters the server's damage is **[?]**; the UI side is
`UIHeroRestraintPanel.lua` (text `counterDes`).

## 5. Combat formulas

### 5.1 Roller `HitHandler` (client-side, verified) **[V]**

Lua `abyssempire/HitHandler.lua`, function `HitHandler:HandleHitEffect(attacker, defender, behitSkillCutName, hitEffect,
skillType, hitFromPos, skillHitType, damageType, impactLevel, x, y, z, lockEndDamage)`. `A(x)` = attacker's attribute `x`,
`D(x)` = defender's, both from `AttributeComponent:Get(EAttributeType.x)`. `hitType` = `skillHitType` (`EHitType`:
**Physics 0, Energy 1**; default Physics). The target's `damageType` is `EDamageType` (Common, Fire, Lightning, Poison,
Cut, BoxSoldierKill, BoxEnemyKill).

```
hitMultiple   = max(0, hitEffect.multiple)            -- only for a RollerHarm effect, else 1
hitPerDamage  = hitEffect.perDamage or 0
hitMultiple  *= bulletDamageDecay:CheckCrossCount(z)   -- if the attacker is a bullet (pierce decay)
skillCoef     = A(COMMON_DAMAGE_PERCENT)  if skillType == Normal
              = A(SKILL_DAMAGE_PERCENT)   if skillType == Active
              = 1 otherwise
if A(ATTACK) <= 0 and hitPerDamage <= 0: no hit

dmgAdd   = A(DamageAddPercent) + (hitType == Physics ? A(physicalDamageAddPercent) : A(energyDamageAddPercent))
monsAdd  = A(toMonsterDamageAddPercent)
critRate = A(CRITICAL_RATE) + A(criticalRateAddPercent)
critMult = A(CRITICAL)      + A(criticalDamageAddPercent)

DEF      = D(DEFENCE); 0 if the attacker has a MechaComponent (drone attack ignores defence)
base     = ATK * ATK / (ATK + DEF * 5)                  -- 0 if ATK + DEF*5 == 0

sub      = D(BeDamageSubPercent) + (Physics ? D(bePhysicalDamageSubPercent) : D(beEnergyDamageSubPercent))
monsSub  = D(beMonsterDamagedSubPercent)
resist   = Physics ? D(physicalDamageResistanceAddPercent) : D(energyDamageResistanceAddPercent)
reduce   = Physics ? D(physicalDamageSubPercent)           : D(energyDamageSubPercent)

damage = hitMultiple * base * skillCoef
       * (1 + dmgAdd + monsAdd)
       * max(0.25, 1 - sub - monsSub)
       * (1 - resist) * (1 - reduce)

rate = max(0, critRate - D(beCriticalRateSubPercent))
if rate > math.random():                                  -- crit
    damage *= max(1.5, critMult - D(beCriticalDamageSubPercent))
damage += (A(PER_MAXHP_ATTACK) + hitPerDamage) * D(FULL_HP)   -- %-of-max-HP part, never crits

if lockEndDamage ~= nil: damage = lockEndDamage           -- fixed damage override
D.HP -= damage                                            -- then death handling, kill / harm records
```

Facts around it:

- `Config.Parameter.minCriticalRate` (0.05) and `maxDamageReduce` (0.1) are read into locals (`MinCriticalRate`,
  `MaxDamageReduce = 1 - 0.1`) but **not used in this function**; the function hard-codes 0.25 and 1.5. `baseCriticalRate`
  = 0 and `baseCriticalDamage` = 2 are Parameter rows; the initial `CRITICAL` attribute is therefore probably 2. **[I]**
- Randomness: only the crit roll (`math.random`). The floating number gets a visual random offset
  (`HarmValueRandom`) that does not change HP. **[V]**
- `EAttributeType` ids (Lua `abyssempire/EAttributeType.lua`): ATTACK 1, DEFENCE 2, HP 3, FULL_HP 4, CRITICAL 6, LEVEL 7,
  MOVE 22, CRITICAL_RATE 23, SKILL_SPEED 25, PER_MAXHP_ATTACK 31, NormalSkillColdTimeRate 35, HP_RECOVER_PER_SECOND 90002,
  COLD_TIME_RATE 90009, COMMON_DAMAGE_PERCENT 20002, SKILL_DAMAGE_PERCENT 20003, skillCdAddPercent 30001,
  toMonsterDamageAddPercent 30002, beMonsterDamagedSubPercent 30003, physicalDamageAddPercent 30004,
  energyDamageAddPercent 30005, bePhysicalDamageSubPercent 30006, beEnergyDamageSubPercent 30007,
  criticalRateAddPercent 30008, criticalDamageAddPercent 30009, beCriticalRateSubPercent 30010,
  beCriticalDamageSubPercent 30011, physicalDamageResistanceAddPercent 30012, energyDamageResistanceAddPercent 30013,
  physicalDamageSubPercent 30014, energyDamageSubPercent 30015, DamageAddPercent 31001, BeDamageSubPercent 31002.
  (The attribute names correspond to benefit names, e.g. `toMonsterDamageAddPercent` 30002 <-> 10026 "DMG to Monsters↑",
  `beCriticalRateSubPercent` 30010 <-> 10031 "Crit Rate Taken↓", `physicalDamageResistanceAddPercent` 30012 <-> 10035
  "Physical DMG RES"; the exact id mapping lives in `BenefitHandler` and is not read yet. **[I]**)
- Worked example (illustration only): ATK 5,000, DEF 4,000, no bonuses, hitMultiple 1, skillCoef 1:
  `base = 5000^2 / (5000 + 20000) = 1000`. Doubling DEF to 8,000 gives `25,000,000 / 45,000 = 555.6`. A 1.5x crit gives 1,500.

### 5.2 The `Formula` table: probable server-side formulas **[V]** text, **[I]**/**[?]** meaning

All 73 are in Appendix A. The client has a runner (`utils/LuaFormulaRule.lua`) with this enum, which names seven of them:

```
LuaFormulaRuleId = { RPGCamp = 50001, RPGCritic = 50002, RPGSolider = 50003, RPGDamage = 50004,
                     RPGHeal = 50005, RPGLifeSteal = 50006, RPGDotDamage = 50007 }
```

**No script I have references these names or calls `FormulaById` with them** (the callers are in a bundle I do not have, or
on the server): so the meaning of the arguments `n1..nN` is not documented anywhere in the files read. What the
expressions themselves allow:

| id    | name         | expression (verbatim)                             | reading                                                                                                   |
| ----- | ------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 50001 | RPGCamp      | `Math.max(0.2,1+n3*n1-n4*(n2+n5))`                | a multiplier floored at 0.2: counter bonus minus a penalty; maybe the faction restraint factor **[?]**    |
| 50002 | RPGCritic    | `Math.max(0.0,0.05+n1-n2)`                        | crit chance = 5 % + attacker crit rate - defender's crit-rate reduction (5 % = `minCriticalRate`) **[I]** |
| 50003 | RPGSolider   | `Math.max(1.0,Math.min(2.0,n1/Math.max(1.0,n2)))` | a soldier-count (or strength) ratio, clamped to [1, 2] **[I]**                                            |
| 50004 | RPGDamage    | see below                                         | the main hit damage, 21 arguments                                                                         |
| 50005 | RPGHeal      | `Math.floor(n1*n2*(1+n3+n4))`                     | heal = base x coefficient x (1 + heal bonuses) **[I]**                                                    |
| 50006 | RPGLifeSteal | `Math.floor(n1*n2)`                               | damage x steal ratio **[I]**                                                                              |
| 50007 | RPGDotDamage | see below                                         | damage over time (burn / poison / bleed), 18 arguments                                                    |
| 50011 | -            | `Math.max(Math.floor((1+n1)*6)*n2,1.0)`           | paired with 50012 and 990103/4 in the AFK config **[?]**                                                  |
| 50012 | -            | `Math.max(Math.floor((1+n1)*9)*n2,1.0)`           | same **[?]**                                                                                              |
| 50013 | -            | `Math.abs(n1 - n2)/((n1 + n2) / 2)`               | relative difference of two numbers **[I]**                                                                |

**`RPGDamage` 50004** (verbatim, indented for reading):

```
Math.max(1.0, Math.floor(
    2.4 * n1 * n2 * (n1 + 40000) / (n1 + 40000 + n3 * 4.5)     -- core: ATK-like n1, count/coef n2, DEF-like n3
  * Math.max(0.2, (1 + n4 - n5))                               -- bonus n4 vs reduction n5
  * n6
  * Math.max(0.2, (1 + n7 - n8))                               -- second bonus / reduction pair
  * Math.max(1.0, n9 * (2 + n10 - n11))                        -- crit part: n9 = crit flag (0/1)?, 2 = baseCriticalDamage
  * Math.max(0.2, (1 - n12))                                   -- reduction / resistance
  * n13                                                        -- a plain multiplier (counter factor?)
  * (1 + n14) * (1 + n15) * (1 + n16)                          -- three more bonuses
  * (0.5 + 0.5 * n17)                                          -- a 50..100 % scaling (hp fraction? soldier ratio?)
  * (1 + n18) * (1 + n19)
  * Math.max(0.2, (1 + n20 - n21))))                           -- last pair
```

Observations **[I]**: the core `n1*(n1+K)/(n1+K+c*n3)` is the same shape as the Roller's `ATK^2/(ATK+5*DEF)`, with `K = 40000`
and `c = 4.5` and a 2.4 constant instead of `K = 0`, `c = 5`; the `2` in the crit term equals `baseCriticalDamage`; each
`max(0.2, 1 + a - b)` is a bonus-minus-reduction pair with a floor of 0.2 (the Roller uses a 0.25 floor on its reduction).
**`RPGDotDamage` 50007** has the same structure with `K = 10000`, `c = 0.8`, floors 0.4 / 0.2, no crit term and
`(0.5 + 0.5*n14)`: a damage-over-time variant.

**The 2001xx family** looks like a different thing: a **force-ratio power law**.

```
200101: Math.max(1.0, 100/3 * Math.pow(n1*(1+(n4-1)*0.1)/n2, 1.35) * n3 * (1+n5) * n6
        * Math.max(1.0, (1+(n7-20)*0.1)) * (1+n8-n9) * (1-0.5*n10))
200104: Math.max(1.0, 100 * Math.pow((n1*n3)/(n2*1.2), 1.2) * (1+n5) * n6 * (1+n4*0.5)
        * Math.max(1.0, (1+(n7-20)*0.1)) * (1+n8-n9) * (1-0.5*n10))
200109: same as 200104
```

**[I]** evidence: `(n1/n2)^1.35` of two strengths (power / HP / soldier count), `(1+n8-n9)` has exactly the shape of
"enemy troop death rate ↑ in PvP" (benefit `10107`) minus "soldier fatality rate ↓ in PvP" (`10108`), and
`Parameter.slg_fight_result_power_coefficient1/2` = 1.2 / 0.9 (the 1.2 also appears in 200104). A plausible reading is
**PvP casualty calculation for world-map marches** (number of soldiers lost / killed from a power ratio), i.e. exactly the
"soldiers in the combat calculation" part. This is a **hypothesis to test** against real reports (section 9).
Other 2001xx / 1008001 / 1008002 / 100301 / 100302 / 300101 / 300102 / 102501 / 102502 expressions (all in Appendix A):
differences with caps (`min(max(0,(n1-n2)*0.02),0.5)`: a 2 % per level difference capped at 50 %), 20 +- difference / 13
or 19.5 (probably rating points), etc. **[?]**

### 5.3 Skills, effects and states

Tables (counts): `Skill` (1,573), `SkillEffect` (1,215), `SkillState` (136), `HeroSkillBase` (2,127, text and `power`),
`HeroSkillUpgrade` (252, costs), `MatchSkill*` (three-match mini game). **[V]**

- `Skill` row keys seen: `id`, `skillType` (0 normal, 1 active, 2 passive: `ERPGSkillType`), `attackType`, `damageType`,
  `target`, `targetSide`, `targetParam`, `targetExtend`, `nharm`, `multiDmg`, `damageFactorExpr` (e.g.
  `"3.69*(1+0.05*n1)"`: `n1` is probably the skill level **[I]**), `damageFactorStar`, `initCd`, `cd`, `wordCd`
  (list of hit offsets in ms: a multi-hit skill), `rockBackCd`, `priority`, `maxCount`, `timelineKey`, `condition`,
  `conditionValue`, `strengthen`, `skillSubType`, `healIgnoreCombatState`, `dodgeRangeRate`. Times in **milliseconds**. **[V]**
- `SkillEffect` row keys: `id`, `skillId`, `stateId`, `effectTiming`, `effectValueExpr` (flat, e.g. `-0.09`),
  `effectValuePctExpr` (e.g. `1*(1+0.05*n1)`), `persistTime` (ms), `triggerCd`, `triggerRateExpr`, `maxCount`, `target`,
  `targetSide`, `targetParam`, `targetExtend`, `attackType`, `attrType`, `actionIndex`, `condition`. **[V]**
- `SkillState` (buff / debuff definition): `stateType` (`ERPGSkillStateType`: Attr1 1, AddHealth 2, Poisoned 3, Burning 4,
  Stun 5, Attr2 6, Bleeding 7, ShieldDamage 8, ...), `attrType`, `isBuff`, `valueExpr`, `resistStates`, clear flags. **[V]**
- `ERPGSkillEffectType`: State 1, InstantBuff 2, Heal 3, ClearDeBuff 4, ClearBuff 5, Attack 7, ResolveBuffDamageBurning 9,
  Summon 10, SummonEmpty 11, ClearBuffByStateType 12, DecreaseCD 14, HealWithPercent 101, ClearBuffByStateID 102, Suicide
  103; `ERPGSkillActionTiming` includes OnEnterCombat 1, OnAfterAttack 2, ...; cast timing Normal 0 / Dead 1. **[V]**
  (Lua `gameplay_common/EnumDefine.lua`.)
- The meaning of the numeric `target` / `targetSide` / `targetParam` codes (who is hit: nearest, lowest HP, all, row, ...)
  is **[?]**: it would be in the targeting code (`SkillTargetCalculator`, `SLGCalculateTargetPosition`,
  `ESLGPositionPriority`), not yet read.
- The repository already holds hand-curated skill numbers in `data/hero_skills.json` (per level, star bonuses, weapon
  bonuses). They can be **cross-checked against `Skill` / `SkillEffect`** to decode the `n1` and the target codes.

### 5.4 Timing and positions

`HeroInfo.attackCd` (e.g. 870 ms), `attackRadius` (800), `rpgAttackRadius` (700), `moveSpeed` (520), `initCd`;
`ArmyTypeAttr.attackCd / moveCd / maxAttackDistance`; `Skill.initCd / cd / wordCd / rockBackCd`; slot positions in
`BattlePosTemplate` (12 rows) and `mapInfo.campSlots`. In the RptRPG player a unit runs an FSM (Idle / Move / Attack / Stun /
Death: Lua `gameplay_rptrpg_fsm_state/`). Whether SLG fights are tick-simulated or purely turn / timeline driven on the server
is **[?]**.

## 6. Soldiers in the combat calculation: what is known

| Question                                        | Answer                                                                                                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| What stats does one soldier have?               | HP, ATK, DEF, morale per tier 1-10 (Appendix B) **[V]**                                                                                             |
| What multiplies them?                           | `(base + flat) * (1 + percent)` with benefits 10093..10100 **[V]**                                                                                  |
| How many soldiers go into a fight?              | Per hero its `soldierCapacity` (server value), summed over the squad **[V]** (formula **[?]**)                                                      |
| Do soldiers deal damage separately from heroes? | **[?]**. Client replay: soldiers are visual; heroes (and drones) are the only units with HP and hits                                                |
| Is soldier HP part of the hero HP in a report?  | Probably (a side's HP % drives soldier deaths) **[I]**; what `allHp` / `initHp` contain **[?]**                                                     |
| How do soldiers die?                            | Replay: survivors = `floor(curHp/initHp * slots)` of the side **[V]**. Real casualties (dead / wounded / hospital): server **[?]**                  |
| Does morale matter?                             | Morale exists as a stat (205 ... 600) and a benefit (10096 / 10100); no use found yet **[?]**                                                       |
| Do tiers matter beyond stats?                   | Higher tier = higher HP / ATK / DEF, `load`; `recruit` / `cure` costs. Slot assignment prefers higher levels first **[V]**                          |
| Counter triangle applies to soldiers?           | The table is named `SoldierRestraint` but its keys 1-3 look like the hero **faction** (`SoldierType` only has 1 and 5) **[I]**; application **[?]** |
| Does soldier ATK feed the hero's damage?        | **[?]** (candidate: n2 / n13 / n17 of formula 50004; soldier ratio 50003)                                                                           |

## 7. Other numbers worth knowing

- `Parameter` (Appendix D): `baseCriticalRate` 0, `baseCriticalDamage` 2, `minCriticalRate` 0.05, `maxDamageReduce` 0.1,
  `wall_reset_defense_percent` 0.25, `wall_DefendValue` 10000, `wall_DefenceFail` 1000, `wall_Fail_DeadSoldierCount` 336,
  `slg_fight_result_power_coefficient1/2` 1.2 / 0.9, `suppress_ability_attack_factor` / `..._defense_factor` 100,
  `hero_skill_attack_parameter_a/b/c` 0.09 / 1.5 / 15, `black_knight_damage_ratio` 0.99, `hell_gate_damage_ratio`
  0.0001, `world_boss_double_damage_num` 200, `battle_damage_compensation_limit` 1. Meaning only known by name **[?]**.
- `fighter_ability_*` = power weights (same numbers as `DefineBenefit.powerFactor`). **[V]**
- Monster / NPC stats: `FightUnitSpecial` (29 rows, effective `hp`, `defence`, `effectType`), `SlgMonsterAttr` (5,061),
  `SlgArmyAttr` (2,672), `SlgNpcHeroConfig` (27), `PvpHeroTestBase` (161) and `PvpBattleTestBase` (12) (the designers'
  PvP test squads: a source of ready-made known inputs **[I]**).

## 8. Constraints from this repository

Per CLAUDE.md (condensed): pure logic goes into `webapp/src/core/` (no DOM / i18n); texts in `en.json` and `de.json`;
data in `data/*.json` with a schema checked by `verify-data`; tests in `test/` with golden files; no `name.de` guessing;
git actions only on request. The existing `data/pack_data.json` heroes have `faction` and `class` already (they match
the in-game `campType` / `armyType`, section 4.2). A battle simulator would add new data (hero stat tables, soldier tiers,
formulas) and therefore **needs a schema decision and approval**, plus a decision about how much game data may be
committed. The raw client files must stay out of the repository.

## 9. Plan towards a simulator

**Phase 0: the goal (decided 2026-11-17).** The first question the simulator answers is **"which possible upgrade brings
more benefit"** (e.g. a hero star vs a soldier tier vs a gear piece). This is a _marginal comparison_: it needs the stat
pipeline and the direction / relative size of each effect on a fight, not the exact outcome of one fight. A good enough
model can therefore be useful before the server formula is fully known, and its quality can be judged by whether it ranks
upgrades like the real fights do (Phase 3). "Who wins this march" is a later, stricter goal.

**Phase 1: reproducible extraction tool** (in the separate tools repo, not the webapp): script the steps of section 2.2
(pull, decrypt, run tables with defaults, decompile), version-stamped (client version, `Version.txt` md5), output to a
git-ignored folder. **Policy (owner, 2026-11-17): documentation only for now. No data extraction tool and no game data in
this repository yet;** this document keeps the source of every fact (section 0 / 2) so a later session can build the
tool and a curated export when needed.

**Phase 2: stat assembly** (`core`, pure): hero level + star + growth coefficients, soldier tiers with the player's
benefits, capacity, bonuses by context (class, faction, attacker / defender). Test oracle: the game's own **power numbers**
(sections 4.4): enter a known hero / soldier set, compare with the on-screen power; they must match to the point.

**Phase 3: calibrate the combat formula on reports.** Collect fights with fully known inputs on both sides (section 11)
and test the candidates in order: (a) the Roller formula (5.1) on one hero vs one hero, (b) `RPGDamage` 50004 with a
tentative argument mapping (5.2), (c) the 2001xx casualty family for soldier losses. Record each fight as a fixture (inputs,
HP before / after per hero, soldier counts before / after, crit counts if shown). Keep the best-fitting formula per mode
and the residuals in this document.

**Phase 4: engine.** Pure `core/battle-*.js`: units (heroes with HP pool and soldiers), skill timeline from `Skill` /
`SkillEffect` / `SkillState`, targeting, buffs / DoT, deterministic tick loop (ms), crit as expectation or seeded random,
result with per-hero damage and casualties. Golden tests like the planner's.

**Phase 5: page.** A new page following the usual pattern (`webapp/src/pages/`, `docs/pages.md`, i18n in both languages).

## 10. Open questions (what is missing or unclear)

| #   | Open point                                                                                                                         | How it could be resolved                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| U1  | Which game modes use system B (Roller) and which A / C                                                                             | read `Modules.lua`, `SLGBattle.lua` entry points; visit modes in-game                                   |
| U2  | The **server** damage formula of a world-map march fight; argument meaning of `n1..nN` in 50004 / 50007 / 2001xx                   | fit against reports (Phase 3); find callers of `FormulaById` in the missing Roller / RptRPG bundles     |
| U3  | What `battleReportUnit.allHp` / `initHp` contain (hero only or hero + soldiers); how casualties are reported                       | read `SLGBattleSettle.lua`, the report viewer, and compare with a real report                           |
| U4  | `GetServerTroopCapacity` (soldiers per hero): formula and inputs                                                                   | compare capacities of known heroes (level / star / bonuses); read `HeroObject` / `HeroUtils` Lua        |
| U5  | How `levelRatio` / `starRatio` (10201..10203) combine with `HeroLevel` / `HeroStar`; final hero ATK / DEF / HP                     | read the `Config` layer (`Config.HeroLevel`, `HeroStarPair`) and `HeroUtils`; test with on-screen stats |
| U6  | All bonus sources (tech, VIP, buildings, workers, drone, gear, lord specialty) and how `BenefitData:GetBenefitValue(id)` sums them | read `logic/BenefitData.lua`, `BenefitHandler.lua`, `Data.WorkerData`                                   |
| U7  | Mapping of benefit ids (10017..10040) to Roller attributes (30001..31002)                                                          | read `BenefitHandler.lua`, `__RollerBenefit.lua`                                                        |
| U8  | Targeting codes (`target`, `targetSide`, `targetParam`, `targetExtend`) of `Skill` / `SkillEffect`                                 | read `SkillTargetCalculator`, `SLGCalculateTargetPosition`; cross-check with `data/hero_skills.json`    |
| U9  | Use of morale (`10096`, `10100`)                                                                                                   | search the Lua for `morale`, `MORALE`; look at report fields                                            |
| U10 | Purpose of `SoldierAttr` rows 8xxx / 9xxx / 2010 and soldier `type` 5                                                              | read the troop UI (`SoldierCell*`), `TroopManager.lua`                                                  |
| U11 | Whether PvP fights are randomised (crit rolls, target choice) on the server, and with which seed                                   | compare two fights with identical inputs                                                                |
| U12 | The AFK battle (`__AFKBattleAgent.lua`) formula wiring (50004 -> 990101 ...)                                                       | read `__AFKBattleConstant.lua` and the AFK modules                                                      |
| U13 | `MapRpg.lua` purpose                                                                                                               | read it                                                                                                 |
| U14 | The Il2CppDumper view of native code (any damage maths in C#?)                                                                     | run Il2CppDumper with `libil2cpp.so` + metadata                                                         |
| U15 | `Source` ids of benefits (701, 702, 801, ... others)                                                                               | table `BenefitSource`, `HqBenefitInfo`                                                                  |
| U16 | Does the client version matter (balance changes)? Table values change between versions                                             | re-extract on each update; the `Version.txt` md5 per bundle shows what changed                          |

## 11. Questions for the owner

**Answered (2026-11-17)**

- **Q1 Goal:** compare possible upgrades and see which brings more benefit (Phase 0 above).
- **Q6 Root:** technically possible for the BlueStacks instance (not enabled; nothing needs it yet).
- **Q7 Version:** not answered; assume the current client (1.0.114) until a game update changes the tables.
- **Q8 Data in the repo:** documentation only for now. No data extraction yet, but keep the source of every fact
  documented (done: sections 0 and 2, appendices).

**Open**

2. **The sample fight (report `327076452806426751`, a march attack by another player on the owner's city, five Ranger
   heroes on both sides).** The owner has the report open in the game. Needed for **both sides**: heroes with stars and
   levels, soldier tier and count per squad, gear / drone / tech if known, and the report's numbers (per-hero damage, HP
   before / after, soldiers lost / wounded / killed, who won, rounds, crit counts). Plan: screenshots taken over ADB
   (`screencap`, no input needed) while the owner has the screen open, read by the assistant itself (no OCR tooling);
   tapping through the report's tabs only with the owner's go-ahead.
3. **More fights:** a few more fights, each varied on one thing (same squads with a different soldier tier, a different
   hero star, with / without a faction advantage). One variable at a time is worth more than many random fights, and it is
   exactly the shape of the "which upgrade is better" question. Arena fights are the easiest source (both formations are
   visible).
4. **Display values:** screenshots of the hero detail and formation screens (shown ATK / DEF / HP, power, troop capacity)
   for a few heroes, to test the stat assembly (section 4) against what the game displays.
5. **Missing bundles:** open the other battle modes once in the game (Burst Battle, AFK / hang-up, Honour Expedition,
   Escort, Radar, main PvE stages) so the client downloads their Lua bundles, then re-pull `ABAsset` over ADB (nothing to
   hand over, just tell the assistant which modes were opened).
6. **Hero roles:** confirm `armyType` 1 / 2 / 3 = tank / carry / support and `campType` 1 / 2 / 3 = Ranger / Warlock /
   Warrior, and that the in-game counter wheel is Ranger > Warrior > Warlock > Ranger.

## 12. Changelog

- 2026-11-17: first version. Extraction recipe, battle systems, stat model, `HitHandler` formula, `Formula` table,
  soldier facts, open questions. Based on client 1.0.114.
- 2026-11-17: owner answers recorded: goal = compare upgrades (Phase 0), documentation only for now (no extraction tool, no
  game data in the repo), root technically possible. Questions 2-5 and 9 still open.

---

# Reference appendices

Generated from the extracted data on 2026-11-17 (client 1.0.114). Regenerate them after a client update.

## Appendix A. `Formula` table, verbatim (73 expressions)

Source: `GameData/basedb_F/basedata_jit` -> table `Formula` (Excel sheet `Formula-公式总表`). `n1..nN` are positional arguments; the client evaluates them with `LuaFormulaRule` (`utils/LuaFormulaRule.lua`: `string.lower`, then `loadstring`, so `Math.floor` etc. resolve to Lua `math`). `Name` is the symbolic name from `LuaFormulaRuleId` / the `name` column of the text layer where it exists.

| id      | expression                                                                                                                                                                                                                                                            |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | `Math.ceil(0.125*Math.pow(n1,0.8925))`                                                                                                                                                                                                                                |
| 2       | `Math.ceil(n1/1000)`                                                                                                                                                                                                                                                  |
| 3       | `Math.ceil(n1/1000)`                                                                                                                                                                                                                                                  |
| 4       | `Math.ceil(n1/600)`                                                                                                                                                                                                                                                   |
| 5       | `Math.ceil(n1/50)`                                                                                                                                                                                                                                                    |
| 11801   | `Math.floor(5000+Math.min(Math.floor(n1/10001),1.0)*1500+Math.min(Math.floor(n1/30001),1.0)*1500+Math.min(Math.floor(n1/50001),1.0)*1500+Math.min(Math.floor(n1/100001),1.0)*2000+Math.min(Math.floor(n1/200001),1.0)*1500+Math.min(Math.floor(n1/300001),1.0)*2000)` |
| 15001   | `Math.floor(50+n1*5)`                                                                                                                                                                                                                                                 |
| 22001   | `Math.ceil((n1*n2)/n3)`                                                                                                                                                                                                                                               |
| 22002   | `n4*n1/n2/n3`                                                                                                                                                                                                                                                         |
| 22003   | `288000*n4*n2*n1/n3`                                                                                                                                                                                                                                                  |
| 27011   | `1000+100*n1`                                                                                                                                                                                                                                                         |
| 32001   | `n1*0`                                                                                                                                                                                                                                                                |
| 36001   | `n1*1+n2*1`                                                                                                                                                                                                                                                           |
| 40001   | `n1*(1-Math.pow(0.5,n2))/0.5`                                                                                                                                                                                                                                         |
| 40002   | `(n1*(1-Math.pow(0.5,n2))/0.5)-n1`                                                                                                                                                                                                                                    |
| 42001   | `Math.min(n1*(8+2*n2),600.0)`                                                                                                                                                                                                                                         |
| 50001   | `Math.max(0.2,1+n3*n1-n4*(n2+n5))`                                                                                                                                                                                                                                    |
| 50002   | `Math.max(0.0,0.05+n1-n2)`                                                                                                                                                                                                                                            |
| 50003   | `Math.max(1.0,Math.min(2.0,n1/Math.max(1.0,n2)))`                                                                                                                                                                                                                     |
| 50004   | `Math.max(1.0,Math.floor(2.4*n1*n2*(n1+40000)/(n1+40000+n3*4.5)*Math.max(0.2,(1+n4-n5))*n6*Math.max(0.2,(1+n7-n8))*Math.max(1.0,n9*(2+n10-n11))*Math.max(0.2,(1-n12))*n13*(1+n14)*(1+n15)*(1+n16)*(0.5+0.5*n17)*(1+n18)*(1+n19)*Math.max(0.2,(1+n20-n21))))`          |
| 50005   | `Math.floor(n1*n2*(1+n3+n4))`                                                                                                                                                                                                                                         |
| 50006   | `Math.floor(n1*n2)`                                                                                                                                                                                                                                                   |
| 50007   | `Math.max(1.0,Math.floor(n1*n2*(n1+10000)/(n1+10000+n3*0.8)*Math.max(0.4,(1+n4-n5))*n6*Math.max(0.4,(1+n7-n8))*(1-n9)*n10*(1+n11)*(1+n12)*(1+n13)*(0.5+0.5*n14)*(1+n15)*(1+n16)*Math.max(0.2,(1+n17-n18))))`                                                          |
| 50011   | `Math.max(Math.floor((1+n1)*6)*n2,1.0)`                                                                                                                                                                                                                               |
| 50012   | `Math.max(Math.floor((1+n1)*9)*n2,1.0)`                                                                                                                                                                                                                               |
| 50013   | `Math.abs(n1 - n2)/((n1 + n2) / 2)`                                                                                                                                                                                                                                   |
| 54001   | `Math.ceil((Math.ceil((10+Math.min(n1-10,0.0))*100+Math.min(Math.floor(n1/10),1.0)*(30+Math.min(n1-40,0.0))*500/5+Math.min(Math.floor(n1/40),1.0)*(20+Math.min(n1-60,0.0))*1800/5)+n3)*n2)`                                                                           |
| 58001   | `Math.ceil(Math.ceil((10+Math.min(n1-10,0.0))*100/10+Math.min(Math.floor(n1/10),1.0)*(30+Math.min(n1-40,0.0))*500/5+Math.min(Math.floor(n1/40),1.0)*(20+Math.min(n1-60,0.0))*1800/5)+Math.pow(1.7,n2)*5000)`                                                          |
| 63002   | `0.14*n1`                                                                                                                                                                                                                                                             |
| 63003   | `Math.ceil(Math.pow(n1,0.5)+5000)`                                                                                                                                                                                                                                    |
| 63004   | `Math.ceil((Math.pow(n1,0.57)+5000))`                                                                                                                                                                                                                                 |
| 63005   | `Math.ceil((Math.pow(n1,0.61)+5000))`                                                                                                                                                                                                                                 |
| 63006   | `Math.ceil((Math.pow(n1,0.638)+5000))`                                                                                                                                                                                                                                |
| 63007   | `Math.ceil((Math.pow(n1,0.642)+5000))`                                                                                                                                                                                                                                |
| 69001   | `0.9`                                                                                                                                                                                                                                                                 |
| 69002   | `1.2`                                                                                                                                                                                                                                                                 |
| 74001   | `Math.floor(n1/0.1)`                                                                                                                                                                                                                                                  |
| 74002   | `Math.floor(n1/10)`                                                                                                                                                                                                                                                   |
| 100301  | `Math.min(Math.max(0.0,(n1-n2)*0.02),0.5)`                                                                                                                                                                                                                            |
| 100302  | `Math.min(Math.max(0.0,(n1-n2)*0.01),0.5)`                                                                                                                                                                                                                            |
| 102501  | `Math.ceil(500*(1-Math.min((n1-n2)*0.1,0.5)))`                                                                                                                                                                                                                        |
| 102502  | `-Math.ceil(500*(1+Math.min((n1-n2)*0.1,0.5)))`                                                                                                                                                                                                                       |
| 103501  | `Math.floor(5000+Math.min(Math.floor(n1/10001),1.0)*1500+Math.min(Math.floor(n1/30001),1.0)*1500+Math.min(Math.floor(n1/50001),1.0)*1500+Math.min(Math.floor(n1/100001),1.0)*2000+Math.min(Math.floor(n1/200001),1.0)*1500+Math.min(Math.floor(n1/300001),1.0)*2000)` |
| 104301  | `Math.max(0.0,Math.floor(n1/10))`                                                                                                                                                                                                                                     |
| 129001  | `Math.min(n1,20000+Math.pow(Math.max(0.0,n1-20000),0.8))`                                                                                                                                                                                                             |
| 200101  | `Math.max(1.0,100/3*Math.pow(n1*(1+(n4-1)*0.1)/n2,1.35)*n3*(1+n5)*n6*Math.max(1.0,(1+(n7-20)*0.1))*(1+n8-n9)*(1-0.5*n10))`                                                                                                                                            |
| 200102  | `Math.max(0.5,1+n1-n2)`                                                                                                                                                                                                                                               |
| 200103  | `Math.max(0.0,n1-n2)`                                                                                                                                                                                                                                                 |
| 200104  | `Math.max(1.0,100*Math.pow((n1*n3)/(n2*1.2),1.2)*(1+n5)*n6*(1+n4*0.5)*Math.max(1.0,(1+(n7-20)*0.1))*(1+n8-n9)*(1-0.5*n10))`                                                                                                                                           |
| 200105  | `Math.ceil(n1*(1+n2)*(2-n3))`                                                                                                                                                                                                                                         |
| 200106  | `Math.ceil(n1*(1+n2))`                                                                                                                                                                                                                                                |
| 200107  | `Math.max(0.0,n2-n1)`                                                                                                                                                                                                                                                 |
| 200108  | `Math.max(0.0,n1)`                                                                                                                                                                                                                                                    |
| 200109  | `Math.max(1.0,100*Math.pow((n1*n3)/(n2*1.2),1.2)*(1+n5)*n6*(1+n4*0.5)*Math.max(1.0,(1+(n7-20)*0.1))*(1+n8-n9)*(1-0.5*n10))`                                                                                                                                           |
| 200110  | `n2 * (n3 + n4 + n5 * 0.513) / 3 + n1`                                                                                                                                                                                                                                |
| 300101  | `Math.min(Math.max(0.0,(n1-n2)*0.02),0.5)`                                                                                                                                                                                                                            |
| 300102  | `Math.min(Math.max(0.0,(n1-n2)*0.01),0.5)`                                                                                                                                                                                                                            |
| 1001001 | `Math.floor(Math.floor(n5+(n1*3500+n3*35000+n2*26000)*n4)*Math.pow(1.25,Math.max(0.0,(n6-5))))`                                                                                                                                                                       |
| 1008001 | `Math.ceil(20+(n1-n2)/13.0)`                                                                                                                                                                                                                                          |
| 1008002 | `Math.ceil(20-(n1-n2)/19.5)`                                                                                                                                                                                                                                          |
| 1042001 | `Math.max(Math.floor(n1*1),1.0)`                                                                                                                                                                                                                                      |
| 1042002 | `Math.max(Math.floor(n1*1.1),1.0)`                                                                                                                                                                                                                                    |
| 1042003 | `Math.max(Math.floor(n1*1.2),1.0)`                                                                                                                                                                                                                                    |
| 1042004 | `Math.max(Math.floor(n1*1.3),1.0)`                                                                                                                                                                                                                                    |
| 1042005 | `Math.max(Math.floor(n1*1.4),1.0)`                                                                                                                                                                                                                                    |
| 1042006 | `Math.max(Math.floor(n1*1.5),1.0)`                                                                                                                                                                                                                                    |
| 1042007 | `Math.max(Math.floor(n1*1.55),1.0)`                                                                                                                                                                                                                                   |
| 1042008 | `Math.max(Math.floor(n1*1.6),1.0)`                                                                                                                                                                                                                                    |
| 1042009 | `Math.max(Math.floor(n1*1.65),1.0)`                                                                                                                                                                                                                                   |
| 1042010 | `Math.max(Math.floor(n1*1.7),1.0)`                                                                                                                                                                                                                                    |
| 1042011 | `Math.max(Math.floor(n1*1.8),1.0)`                                                                                                                                                                                                                                    |
| 1042012 | `Math.max(Math.floor(n1*1.9),1.0)`                                                                                                                                                                                                                                    |
| 1048001 | `n1*(2-n2/n3)`                                                                                                                                                                                                                                                        |

## Appendix B. `SoldierAttr`, the real troop tiers (type 1, ids 1001-1010)

Source: table `SoldierAttr` (Excel `Soldier_士兵`). `soldierBenefit` = list of `{Type, Value, Source: 801}`; the four values below are benefit types 10093 / 10094 / 10095 / 10096. `Power` is the client display value (`FormationUtils.GetSingleSoldierAbility`): `HP*0.15 + ATK*12.5 + DEF*7`, before the player's own bonuses. Ids 8001-8010 / 9001-9010 (type 5) repeat tier 1-10 values; 2010 is an odd row (HP 116, ATK 0.3, morale 9.375). Purpose of the 8xxx / 9xxx / 2010 rows is unknown.

| id   | tier | HP   | ATK  | DEF  | morale | load | power/soldier | unlock camp lvl | train s | heal s |
| ---- | ---- | ---- | ---- | ---- | ------ | ---- | ------------- | --------------- | ------- | ------ |
| 1001 | 1    | 116  | 0.3  | 0.3  | 205    | 400  | 23.2          | 1               | 40      | 12     |
| 1002 | 2    | 174  | 0.5  | 0.5  | 224    | 600  | 35.8          | 3               | 60      | 18     |
| 1003 | 3    | 417  | 1    | 1    | 245    | 800  | 82.0          | 6               | 80      | 24     |
| 1004 | 4    | 1077 | 2.6  | 2.6  | 268    | 1000 | 212.2         | 10              | 100     | 30     |
| 1005 | 5    | 2082 | 5    | 5    | 295    | 1200 | 409.8         | 14              | 120     | 36     |
| 1006 | 6    | 2939 | 7    | 7    | 325    | 1400 | 577.3         | 17              | 140     | 42     |
| 1007 | 7    | 3960 | 9.5  | 9.5  | 370    | 1600 | 779.2         | 20              | 160     | 48     |
| 1008 | 8    | 5409 | 13   | 13   | 425    | 1800 | 1064.8        | 24              | 180     | 54     |
| 1009 | 9    | 6881 | 16.5 | 16.5 | 500    | 2000 | 1353.9        | 27              | 200     | 60     |
| 1010 | 10   | 8380 | 20   | 20   | 600    | 2200 | 1647.0        | 30              | 220     | 66     |

## Appendix C. Benefit types relevant to combat (`DefineBenefit`)

Source: table `DefineBenefit` (numbers: `powerFactor`, `paramType`: 1 = percent / fraction, 2 = flat value) + the English text layer `GameData/basedb_F/en` -> `DefineBenefit` (names). Range 10001-10300 and 30000-39999 only (182 rows); all 346 rows are in the extracted data. `powerFactor` is the weight in the _power_ display value, not a combat factor. Most percent benefits have a power factor that looks like `value * 1e6 / something` (e.g. 156800): they are weights for `value` expressed as a fraction (0.01 = 1 %).

| id    | name                                     | powerFactor | paramType |
| ----- | ---------------------------------------- | ----------- | --------- |
| 10001 | CMD                                      | 0           | 2         |
| 10002 | Hero HP                                  | 0.15        | 2         |
| 10003 | Hero ATK                                 | 12.5        | 2         |
| 10004 | Hero DEF                                 | 7           | 2         |
| 10005 | Hero HP↑                                 | 0           | 1         |
| 10006 | Hero ATK↑                                | 0           | 1         |
| 10007 | Hero DEF↑                                | 0           | 1         |
| 10008 | Ranger Hero HP↑                          | 0           | 1         |
| 10009 | Ranger Hero ATK↑                         | 0           | 1         |
| 10010 | Ranger Hero DEF↑                         | 0           | 1         |
| 10011 | Warlock Hero HP↑                         | 0           | 1         |
| 10012 | Warlock Hero ATK↑                        | 0           | 1         |
| 10013 | Warlock Hero DEF↑                        | 0           | 1         |
| 10014 | Warrior Hero HP↑                         | 0           | 1         |
| 10015 | Warrior Hero ATK↑                        | 0           | 1         |
| 10016 | Warrior Hero DEF↑                        | 0           | 1         |
| 10017 | Hero DMG Dealt↑                          | 156800      | 1         |
| 10018 | Hero Physical DMG↑                       | 156800      | 1         |
| 10019 | Hero Energy DMG↑                         | 156800      | 1         |
| 10020 | Ranger Hero DMG↑                         | 156800      | 1         |
| 10021 | Warlock Hero DMG↑                        | 156800      | 1         |
| 10022 | Warrior Hero DMG↑                        | 156800      | 1         |
| 10023 | Hero DMG Taken↓                          | 1050000     | 1         |
| 10024 | Hero Physical DMG Taken↓                 | 525000      | 1         |
| 10025 | Hero Energy DMG Taken↓                   | 525000      | 1         |
| 10026 | DMG to Monsters↑                         | 78400       | 1         |
| 10027 | Monster DMG Taken↓                       | 131250      | 1         |
| 10028 | DMG Dealt When Countering↑               | 156800      | 1         |
| 10029 | DMG Taken When Countered↓                | 351300      | 1         |
| 10030 | Crit Rate↑                               | 313600      | 1         |
| 10031 | Crit Rate Taken↓                         | 351300      | 1         |
| 10032 | Crit DMG↑                                | 78400       | 1         |
| 10033 | Crit DMG Taken↓                          | 78400       | 1         |
| 10034 | Skill Cooldown Speed                     | 0           | 1         |
| 10035 | Physical DMG RES                         | 525000      | 1         |
| 10036 | Energy DMG RES                           | 525000      | 1         |
| 10037 | DMG RES                                  | 1050000     | 1         |
| 10038 | Physical DMG↓                            | 525000      | 1         |
| 10039 | Energy DMG↓                              | 525000      | 1         |
| 10040 | DMG↓                                     | 1050000     | 1         |
| 10041 | Hero ATK↑ when attacking Trade Caravans  | 0           | 1         |
| 10042 | Hero DEF↑ when attacking Trade Caravans  | 0           | 1         |
| 10043 | Hero HP↑ when attacking Trade Caravans   | 0           | 1         |
| 10044 | Hero ATK↑ when defending Trade Caravans  | 0           | 1         |
| 10045 | Hero DEF↑ when defending Trade Caravans  | 0           | 1         |
| 10046 | Hero HP↑ when defending Trade Caravans   | 0           | 1         |
| 10047 | Hero ATK↑ in PvP Battles (Attacker)      | 0           | 1         |
| 10048 | Hero DEF↑ in PvP Battles (Attacker)      | 0           | 1         |
| 10049 | Hero HP↑ in PvP Battles (Attacker)       | 0           | 1         |
| 10050 | Hero ATK↑ in PvP Battles (Defender)      | 0           | 1         |
| 10051 | Hero DEF↑ in PvP Battles (Defender)      | 0           | 1         |
| 10052 | Hero HP↑ in PvP Battles (Defender)       | 0           | 1         |
| 10053 | Hero ATK↑ when Squad 1 attacks a city    | 0           | 1         |
| 10054 | Hero ATK↑ when Squad 1 defends a city    | 0           | 1         |
| 10055 | Hero DEF↑ when Squad 1 attacks a city    | 0           | 1         |
| 10056 | Hero DEF↑ when Squad 1 defends a city    | 0           | 1         |
| 10057 | Hero HP↑ when Squad 1 attacks a city     | 0           | 1         |
| 10058 | Hero HP↑ when Squad 1 defends a city     | 0           | 1         |
| 10059 | Squad 1 DMG to Monsters↑                 | 0           | 1         |
| 10060 | Squad 1 Hero DMG Taken from Monsters↓    | 0           | 1         |
| 10061 | Squad 1 Hero Physical DMG↑               | 0           | 1         |
| 10062 | Squad 1 Hero Energy DMG↑                 | 0           | 1         |
| 10063 | Hero ATK↑ when Squad 2 attacks a city    | 0           | 1         |
| 10064 | Hero ATK↑ when Squad 2 defends a city    | 0           | 1         |
| 10065 | Hero DEF↑ when Squad 2 attacks a city    | 0           | 1         |
| 10066 | Hero DEF↑ when Squad 2 defends a city    | 0           | 1         |
| 10067 | Hero HP↑ when Squad 2 attacks a city     | 0           | 1         |
| 10068 | Hero HP↑ when Squad 2 defends a city     | 0           | 1         |
| 10069 | Squad 2 DMG to Monsters↑                 | 0           | 1         |
| 10070 | Squad 2 Hero DMG Taken from Monsters↓    | 0           | 1         |
| 10071 | Squad 2 Hero Physical DMG↑               | 0           | 1         |
| 10072 | Squad 2 Hero Energy DMG↑                 | 0           | 1         |
| 10073 | Hero ATK↑ when Squad 3 attacks a city    | 0           | 1         |
| 10074 | Hero ATK↑ when Squad 3 defends a city    | 0           | 1         |
| 10075 | Hero DEF↑ when Squad 3 attacks a city    | 0           | 1         |
| 10076 | Hero DEF↑ when Squad 3 defends a city    | 0           | 1         |
| 10077 | Hero HP↑ when Squad 3 attacks a city     | 0           | 1         |
| 10078 | Hero HP↑ when Squad 3 defends a city     | 0           | 1         |
| 10079 | Squad 3 DMG to Monsters↑                 | 0           | 1         |
| 10080 | Squad 3 Hero DMG Taken from Monsters↓    | 0           | 1         |
| 10081 | Squad 3 Hero Physical DMG↑               | 0           | 1         |
| 10082 | Squad 3 Hero Energy DMG↑                 | 0           | 1         |
| 10083 | Hero ATK↑ when Squad 4 attacks a city    | 0           | 1         |
| 10084 | Hero ATK↑ when Squad 4 defends a city    | 0           | 1         |
| 10085 | Hero DEF↑ when Squad 4 attacks a city    | 0           | 1         |
| 10086 | Hero DEF↑ when Squad 4 defends a city    | 0           | 1         |
| 10087 | Hero HP↑ when Squad 4 attacks a city     | 0           | 1         |
| 10088 | Hero HP↑ when Squad 4 defends a city     | 0           | 1         |
| 10089 | Squad 4 DMG to Monsters↑                 | 0           | 1         |
| 10090 | Squad 4 Hero DMG Taken from Monsters↓    | 0           | 1         |
| 10091 | Squad 4 Hero Physical DMG↑               | 0           | 1         |
| 10092 | Squad 4 Hero Energy DMG↑                 | 0           | 1         |
| 10093 | Soldier Base HP                          | 0.15        | 2         |
| 10094 | Soldier Base ATK                         | 12.5        | 2         |
| 10095 | Soldier Base DEF                         | 7           | 2         |
| 10096 | Soldier Morale                           | 0           | 2         |
| 10097 | Soldier HP↑                              | 0           | 1         |
| 10098 | Soldier ATK↑                             | 0           | 1         |
| 10099 | Soldier DEF↑                             | 0           | 1         |
| 10100 | Soldier Morale↑                          | 0           | 1         |
| 10101 | Overall March Speed↑                     | 0           | 1         |
| 10102 | March Speed Towards Players↑             | 0           | 1         |
| 10103 | March Speed to Cities Increases          | 0           | 1         |
| 10104 | March Speed↑ when Reinforcing            | 0           | 1         |
| 10105 | March Speed in Cursed Land↑              | 0           | 1         |
| 10106 | Soldier Load↑                            | 0           | 1         |
| 10107 | Enemy Troop Death Rate↑ in PvP           | 0           | 1         |
| 10108 | Soldier Fatality Rate↓ in PvP            | 0           | 1         |
| 10109 | Barrack Casualties ↓ when Breached       | 0           | 1         |
| 10110 | Hero HP↑ when attacking Trade Caravans   | 0           | 1         |
| 10111 | Hero ATK↑ when attacking Trade Caravans  | 0           | 1         |
| 10112 | Hero DEF↑ when attacking Trade Caravans  | 0           | 1         |
| 10113 | Hero HP↑ when defending Trade Caravans   | 0           | 1         |
| 10114 | Hero ATK↑ when defending Trade Caravans  | 0           | 1         |
| 10115 | Hero DEF↑ when defending Trade Caravans  | 0           | 1         |
| 10116 | Ranger Hero CMD                          | 0           | 2         |
| 10117 | Ranger Hero HP                           | 0           | 2         |
| 10118 | Ranger Hero ATK                          | 0           | 2         |
| 10119 | Ranger Hero DEF                          | 0           | 2         |
| 10120 | Warlock Hero CMD                         | 0           | 2         |
| 10121 | Warlock Hero HP                          | 0           | 2         |
| 10122 | Warlock Hero ATK                         | 0           | 2         |
| 10123 | Warlock Hero DEF                         | 0           | 2         |
| 10124 | Warrior Hero CMD                         | 0           | 2         |
| 10125 | Warrior Hero HP                          | 0           | 2         |
| 10126 | Warrior Hero ATK                         | 0           | 2         |
| 10127 | Warrior Hero DEF                         | 0           | 2         |
| 10128 | Squad 1 Hero ATK↑                        | 0           | 1         |
| 10129 | Squad 1 Hero DEF↑                        | 0           | 1         |
| 10130 | Squad 1 Hero HP↑                         | 0           | 1         |
| 10131 | Squad 1 March Speed to Monsters↑         | 0           | 1         |
| 10132 | Squad 1 March Speed to Doctors Increased | 0           | 1         |
| 10133 | Squad 1 March Speed to Resource Spots↑   | 0           | 1         |
| 10134 | Squad 1 March Speed↑                     | 0           | 1         |
| 10135 | Squad 2 Hero ATK↑                        | 0           | 1         |
| 10136 | Squad 2 Hero DEF↑                        | 0           | 1         |
| 10137 | Squad 2 Hero HP↑                         | 0           | 1         |
| 10138 | Squad 2 March Speed to Monsters↑         | 0           | 1         |
| 10139 | Squad 2 March Speed to Doctors↑          | 0           | 1         |
| 10140 | Squad 2 March Speed to Resource Spots↑   | 0           | 1         |
| 10141 | Squad 2 March Speed↑                     | 0           | 1         |
| 10142 | Squad 3 Hero ATK↑                        | 0           | 1         |
| 10143 | Squad 3 Hero DEF↑                        | 0           | 1         |
| 10144 | Squad 3 Hero HP↑                         | 0           | 1         |
| 10145 | Squad 3 March Speed to Monsters↑         | 0           | 1         |
| 10146 | Squad 3 March Speed to Doctors↑          | 0           | 1         |
| 10147 | Squad 3 March Speed to Resource Spots↑   | 0           | 1         |
| 10148 | Squad 3 March Speed↑                     | 0           | 1         |
| 10149 | Squad 4 Hero ATK↑                        | 0           | 1         |
| 10150 | Squad 4 Hero DEF↑                        | 0           | 1         |
| 10151 | Squad 4 Hero HP↑                         | 0           | 1         |
| 10152 | Squad 4 March Speed to Monsters↑         | 0           | 1         |
| 10153 | Squad 4 March Speed to Doctors↑          | 0           | 1         |
| 10154 | Squad 4 March Speed to Resource Spots↑   | 0           | 1         |
| 10155 | Squad 4 March Speed↑                     | 0           | 1         |
| 10156 | Raven HP                                 | 0.15        | 2         |
| 10157 | Raven ATK                                | 12.5        | 2         |
| 10158 | Raven DEF                                | 7           | 2         |
| 10159 | Soldier Load                             | 0           | 2         |
| 10160 | Hero HP↑ when participating in a Rally   | 0           | 1         |
| 10161 | Hero ATK↑ When Participating in a Rally  | 0           | 1         |
| 10162 | Hero DEF↑ when participating in a Rally  | 0           | 1         |
| 10163 | Hero HP↑ when garrisoned                 | 0           | 1         |
| 10164 | Hero ATK↑ When Garrisoned                | 0           | 1         |
| 10165 | Hero DEF↑ when garrisoned                | 0           | 1         |
| 10166 | Squad 1 Enemy Troop Death Rate↑ in PvP   | 0           | 1         |
| 10167 | Squad 2 Enemy Troop Death Rate↑ in PvP   | 0           | 1         |
| 10168 | Squad 3 Enemy Troop Death Rate↑ in PvP   | 0           | 1         |
| 10169 | Squad 4 Enemy Troop Death Rate↑ in PvP   | 0           | 1         |
| 10201 | Hero HP Growth Coefficient               | 0           | 1         |
| 10202 | Hero ATK Growth Coefficient              | 0           | 1         |
| 10203 | Hero DEF Growth Coefficient              | 0           | 1         |
| 30001 | Defense Shield                           | 0           | 2         |
| 30002 | Extra Diamonds on Top-ups                | 0           | 1         |
| 30003 | Stamina Cost for Monster Hunt            | 0           | 2         |
| 30004 | Farm Limit                               | 0           | 2         |
| 30005 | Lumberyard Limit                         | 0           | 2         |
| 30006 | Herb Garden Limit                        | 0           | 2         |
| 30007 | Training Grounds Limit                   | 0           | 2         |
| 30008 | Max Infirmaries                          | 0           | 2         |
| 30009 | Barracks Limit                           | 0           | 2         |
| 31001 | Home Buff                                | 0           | 1         |

## Appendix D. `Parameter` constants possibly relevant to combat

Source: table `Parameter` (864 rows, `{id, value}`), read in Lua as `Config.Parameter.<id>.value`. Filtered by keyword; the meaning of most of these is known by name only (section 7).

| id                                           | value   |
| -------------------------------------------- | ------- |
| SlgShowSoldierBuildId                        | 1020    |
| alliance_competition_rank_weight_power       | 3       |
| arena_update_defencive_team_interval_seconds | 60      |
| attack_speed_scale                           | 1       |
| back_speed_scale                             | 1       |
| baseCriticalDamage                           | 2       |
| baseCriticalRate                             | 0       |
| battle_damage_compensation_center_limit      | 1       |
| battle_damage_compensation_limit             | 1       |
| black_knight_damage_ratio                    | 0.99    |
| crLevel_Soldier_Pos                          | 50      |
| fighter_ability_all_damage_sub               | 1050000 |
| fighter_ability_attack                       | 12.5    |
| fighter_ability_be_damage_sub                | 1050000 |
| fighter_ability_be_energy_damage_sub         | 525000  |
| fighter_ability_be_monster_damage_sub        | 131250  |
| fighter_ability_be_physical_damage_sub       | 525000  |
| fighter_ability_ceitical_damage              | 78400   |
| fighter_ability_ceitical_damage_sub_percent  | 78400   |
| fighter_ability_ceitical_rate                | 313600  |
| fighter_ability_ceitical_rate_sub_percent    | 156800  |
| fighter_ability_crt                          | 15680   |
| fighter_ability_crt_damage_sub               | 78400   |
| fighter_ability_crt_damage_up                | 78400   |
| fighter_ability_crt_sub                      | 156800  |
| fighter_ability_crt_up                       | 313600  |
| fighter_ability_damage                       | 156800  |
| fighter_ability_damage_resistance            | 1050000 |
| fighter_ability_damage_sub                   | 1050000 |
| fighter_ability_damage_up                    | 156800  |
| fighter_ability_damageup_monster_sub         | 131250  |
| fighter_ability_damageup_monster_up          | 78400   |
| fighter_ability_defense                      | 7       |
| fighter_ability_energy_damage                | 156800  |
| fighter_ability_energy_damage_resistance     | 525000  |
| fighter_ability_eng_damage_sub               | 525000  |
| fighter_ability_health                       | 0.15    |
| fighter_ability_monster_damage               | 78400   |
| fighter_ability_phy_damage_sub               | 525000  |
| fighter_ability_physical_damage              | 156800  |
| fighter_ability_physical_damage_resistance   | 525000  |
| fighter_ability_restrain_be_damage_sub       | 351300  |
| fighter_ability_restrain_damage              | 156800  |
| fighter_ability_restrain_sub                 | 351300  |
| fighter_ability_restrain_up                  | 156800  |
| fighter_ability_soldier                      | 0       |
| fighter_ability_uav_attack                   | 12.5    |
| fighter_ability_uav_defense                  | 7       |
| fighter_ability_uav_health                   | 0.15    |
| first_monster_power                          | 105     |
| go_to_attack_city_bubble_time                | 3       |
| hangup_fast_one_cost_power                   | 0       |
| hell_gate_damage_ratio                       | 0.0001  |
| hero_skill_attack_parameter_a                | 0.09    |
| hero_skill_attack_parameter_b                | 1.5     |
| hero_skill_attack_parameter_c                | 15      |
| hero_skill_unlock_click_time                 | 0.75    |
| killed_soldiers_show                         | 0       |
| match_fight_result_power_coefficient1        | 1.2     |
| match_fight_result_power_coefficient2        | 0.9     |
| maxDamageReduce                              | 0.1     |
| minCriticalRate                              | 0.05    |
| monopoly_wall_in_interval                    | 0.3     |
| parade_ground_soldier_promotion_count        | 500     |
| parade_ground_soldier_scale                  | 0.6     |
| power_daily_free_receive_cd                  | 240     |
| power_daily_free_receive_count               | 50      |
| power_daily_free_receive_times               | 2       |
| power_limit                                  | 120     |
| power_up_unlock_level                        | 1       |
| radarPower_add_distance                      | 50      |
| radarPower_unlock_level                      | 5       |
| recovery_power_time                          | 300000  |
| roller_ArmedCar_MonsterDamage                | 1       |
| season2_break_ice_cost_power                 | 5       |
| slg_fight_result_power_coefficient1          | 1.2     |
| slg_fight_result_power_coefficient2          | 0.9     |
| soldier_appear_interval                      | 0.4     |
| suggest_power_num                            | 4672500 |
| support_hero8_damage                         | 32563   |
| suppress_ability_attack_factor               | 100     |
| suppress_ability_defense_factor              | 100     |
| suppress_ability_health_factor               | 100     |
| suppress_ability_parameter_a                 | 1       |
| suppress_ability_parameter_b                 | 2.5     |
| tech_research_critical_base_times            | 20      |
| tech_research_critical_exp_multiple          | 5       |
| tech_research_critical_percent               | 10      |
| volcano_refresh_damage                       | 50      |
| volcano_soldier_scale                        | 10      |
| wall_DefenceFail                             | 1000    |
| wall_DefendValue                             | 10000   |
| wall_Fail_DeadSoldierCount                   | 336     |
| wall_FirePrice                               | 100     |
| wall_FireSpeed                               | -1      |
| wall_FireTime                                | 1800000 |
| wall_FixCd                                   | 30      |
| wall_FixPrice                                | 20      |
| wall_FixSpeed                                | 1       |
| wall_FixValue                                | 2000    |
| wall_of_honor                                | 20      |
| wall_reset_defense_percent                   | 0.25    |
| wall_unlock_allfrog                          | 1012    |
| world_boss_double_damage_num                 | 200     |
| zonecontest_rank_rank201To500_weight_power   | 5       |
| zonecontest_rank_rank21To50_weight_power     | 10      |
| zonecontest_rank_rank4To20_weight_power      | 20      |
| zonecontest_rank_rank51To200_weight_power    | 10      |
| zonecontest_rank_top3_weight_power           | 30      |
| zonecontest_rank_weight_power                | 3       |
| zonecontest_rank_weight_top100power          | 4       |
| zonecontest_rank_weight_union_power          | 6       |
| zonecontest_rank_weight_union_top3_power     | 7       |

## Appendix E. Table catalog (battle-relevant)

Row counts are from the extraction of 2026-11-17 (client 1.0.114). Excel sheet names are the designers' own descriptions (Chinese).

| group                  | table                      | rows | Excel sheet                  |
| ---------------------- | -------------------------- | ---- | ---------------------------- |
| Hero                   | HeroAwakenBreak            | 903  | Hero_新英雄                  |
| Hero                   | HeroAwakenLevel            | 600  | Hero_新英雄                  |
| Hero                   | HeroAwakenShow             | 75   | Hero_新英雄                  |
| Hero                   | HeroCamp                   | 3    | Hero_新英雄                  |
| Hero                   | HeroCampAttr               | 5    | Hero_新英雄                  |
| Hero                   | HeroCampScore              | 5    | Hero_新英雄                  |
| Hero                   | HeroGrowth                 | 15   | Activity_HeroGrowth_英雄返利 |
| Hero                   | HeroInfo                   | 317  | Hero_新英雄                  |
| Hero                   | HeroLevel                  | 300  | Hero_新英雄                  |
| Hero                   | HeroModel                  | 33   | Hero_新英雄                  |
| Hero                   | HeroSkillBase              | 2127 | Hero_新英雄                  |
| Hero                   | HeroSkillShow              | 11   | Hero_新英雄                  |
| Hero                   | HeroSkillUpgrade           | 252  | Hero_新英雄                  |
| Hero                   | HeroStar                   | 102  | Hero_新英雄                  |
| Hero                   | HeroUniqueEquipment        | 51   | Hero_新英雄                  |
| Hero                   | HeroUniqueEquipmentSmelt   | 600  | HeroUniqueEquipment_英雄专武 |
| Skill / buff           | MatchSkill                 | 803  | MatchSkill_三消技能          |
| Skill / buff           | MatchSkillDesc             | 181  | MatchSkill_三消技能          |
| Skill / buff           | MatchSkillImpact           | 674  | MatchSkill_三消技能          |
| Skill / buff           | MatchSkillState            | 86   | MatchSkill_三消技能          |
| Skill / buff           | Skill                      | 1573 | J-技能表（slg）              |
| Skill / buff           | SkillEffect                | 1215 | J-技能表（slg）              |
| Skill / buff           | SkillState                 | 136  | J-技能表（slg）              |
| Soldier / army         | ArmyTypeAttr               | 2    | Soldier_士兵                 |
| Soldier / army         | SlgArmyAttr                | 2672 | SlgMonster_SLG怪物           |
| Soldier / army         | SoldierAttr                | 31   | Soldier_士兵                 |
| Soldier / army         | SoldierPvpShow             | 6    | Soldier_士兵                 |
| Soldier / army         | SoldierRestraint           | 6    | Soldier_士兵                 |
| Soldier / army         | SoldierType                | 2    | Soldier_士兵                 |
| Monster / NPC          | FightUnitSpecial           | 29   | N-NPC怪物信息总表            |
| Monster / NPC          | MonsterProfile             | 49   | MonsterAvatar_怪物头像       |
| Monster / NPC          | SeasonSlgMonsterInfo       | 396  | SlgMonster_SLG怪物           |
| Monster / NPC          | SlgMonsterAttr             | 5061 | SlgMonster_SLG怪物           |
| Monster / NPC          | SlgMonsterInfo             | 1333 | SlgMonster_SLG怪物           |
| Monster / NPC          | SlgNpcHeroConfig           | 27   | N-NPC怪物信息总表            |
| Stats / formulas       | BenefitSource              | 29   | Benefit_SLG加成属性配置表    |
| Stats / formulas       | DefineBenefit              | 346  | Benefit_SLG加成属性配置表    |
| Stats / formulas       | EquipmentBase              | 16   | Equipment_新版装备           |
| Stats / formulas       | EquipmentPromotion         | 88   | Equipment_新版装备           |
| Stats / formulas       | EquipmentStrengthen        | 436  | Equipment_新版装备           |
| Stats / formulas       | Formula                    | 73   | Formula-公式总表             |
| Stats / formulas       | LordJobSkill               | 72   | L-领主专长                   |
| Stats / formulas       | LordJobSkillItem           | 1    | L-领主专长                   |
| Stats / formulas       | LordJobSkillLevelEffect    | 287  | L-领主专长                   |
| Stats / formulas       | Parameter                  | 864  | Parameter_常量参数           |
| Stats / formulas       | UavAdvance                 | 900  | Uav_无人机                   |
| Stats / formulas       | UavAdvanceIncreaseSkill    | 152  | Uav_无人机                   |
| Stats / formulas       | UavComponent               | 2448 | Uav_无人机                   |
| Stats / formulas       | UavComponentSuit           | 24   | Uav_无人机                   |
| Stats / formulas       | UavLevel                   | 766  | Uav_无人机                   |
| Stats / formulas       | UavModuleStar              | 188  | Uav_无人机                   |
| Battle setup / results | AEArena                    | 5    | AEArena_竞技场               |
| Battle setup / results | AEArenaAchievement         | 91   | AEArena_竞技场               |
| Battle setup / results | AEArenaBattleCountReward   | 12   | AEArena_竞技场               |
| Battle setup / results | AEArenaBattleReward        | 2    | AEArena_竞技场               |
| Battle setup / results | AEArenaCost                | 33   | AEArena_竞技场               |
| Battle setup / results | AEArenaGroup               | 46   | AEArena_竞技场               |
| Battle setup / results | AEArenaMatch               | 48   | AEArena_竞技场               |
| Battle setup / results | AEArenaNpc                 | 380  | AEArena_竞技场               |
| Battle setup / results | AEArenaSeasonReward        | 135  | AEArena_竞技场               |
| Battle setup / results | AEArenaSeasonRewardDisplay | 5    | AEArena_竞技场               |
| Battle setup / results | AEArenaSeasonUnionReward   | 12   | AEArena_竞技场               |
| Battle setup / results | BattlePosTemplate          | 12   | Z-战斗地图站位表             |
| Battle setup / results | FightSettle                | 53   | World_大世界                 |
| Battle setup / results | FightSettleShow            | 11   | World_大世界                 |
| Battle setup / results | PvpBattleTestBase          | 12   | Z-战斗pvp测试                |
| Battle setup / results | PvpDroneTestBase           | 4    | Z-战斗pvp测试                |
| Battle setup / results | PvpHeroTestBase            | 161  | Z-战斗pvp测试                |
| Battle setup / results | ReportCompare              | 14   | ReportCompare_战报对比       |

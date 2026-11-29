## ADDED Requirements

### Requirement: 查看本人可访问的旅行

接口 SHALL 仅返回当前账号有成员关系的旅行，并返回该账号在每趟旅行中的角色。

#### Scenario: 成员查看旅行

- **WHEN** 有旅行成员关系的账号请求旅行列表
- **THEN** 接口返回 `200`、该旅行和对应角色

#### Scenario: 非成员查看列表

- **WHEN** 已登录账号没有任何旅行成员关系
- **THEN** 接口返回 `200` 和空数组

#### Scenario: 未登录请求

- **WHEN** 未登录调用任一旅行接口
- **THEN** 接口返回 `401` 和 `UNAUTHENTICATED`

### Requirement: 创建私人旅行

接口 SHALL 校验名称、目的地、日期和时区，并将创建者设为新旅行的所有者。

#### Scenario: 创建并刷新

- **WHEN** 已登录账号提交合法旅行并刷新列表
- **THEN** 创建返回 `201`，随后列表包含这趟旅行和 `owner` 角色
- **AND** 其他非成员账号的列表不包含这趟旅行

#### Scenario: 日期不合法

- **WHEN** 结束日期早于开始日期或日期不存在
- **THEN** 接口返回 `400` 和 `INVALID_INPUT`

### Requirement: 本地开发使用一致的模拟数据

Web 和 Fastify 的本地模拟模式 SHALL 使用同一组账号、样例和规则。模拟身份仅可用于本地开发。

#### Scenario: 前后端独立启动

- **WHEN** 开发者单独启动 Web 或 Fastify
- **THEN** 两种模拟模式均可验证成员、非成员和未登录状态

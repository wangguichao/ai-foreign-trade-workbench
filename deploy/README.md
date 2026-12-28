# 单客户生产上线与恢复

本包适用于一台自管主机上的单套生产服务。命令从仓库根目录执行，使用 Docker Compose 2.24.4 或更高版本、Linux 容器和 Windows PowerShell 5.1。域名示例为 `app.example.com`，上线时换成自己控制的域名。

## 上线

1. 将域名解析到主机。防火墙只开放业务需要的 TCP 80 和 443，数据库、队列、对象桶、Web 和 API 均不映射宿主机端口。生产网络及卷与本地演示分开。不要把无关容器接入生产网络。
2. 从 `.env.example` 复制一份本地 `.env`，限制为运维账号可读。设置 `PUBLIC_DOMAIN` 为裸域名，设置 `ADMIN_EMAIL` 和至少 16 位随机 `ADMIN_PASSWORD`。替换 `S3_ACCESS_KEY`，分别生成独立的 `POSTGRES_PASSWORD` 和 `S3_SECRET_KEY`，每项至少 24 位。使用 URL 安全随机字符，数据库密码会拼入连接串。单独保管至少 32 位的 `TOKEN_ENCRYPTION_KEY`，丢失后无法恢复渠道凭据。将这些值和备份分开加密保管。启动检查拒绝空值、短口令和示例域名。首次建库后在页面修改负责人密码，后续修改初始化变量不会覆盖已有账号。
3. 保持两个供应商模式为 `mock`，只在获得授权后启用真实调用。执行下列命令。避免把完整 Compose 输出写入日志。

```powershell
$prod = @('compose','-f','docker-compose.yml','-f','deploy/docker-compose.prod.yml')
docker @prod config --quiet
docker @prod up -d --build
docker @prod ps
```

Caddy 自动向 Let's Encrypt 申请证书并将 HTTP 跳转到 HTTPS。检查证书、`/v1/health`、登录及改密。Web 使用同域 `/v1`，Caddy 转发至容器的 18900 和 18901，上传请求体上限 20 MB。生产仅信任一跳代理，切勿直连 API 或直接套用多层代理。检查 Cookie 的 Secure、HttpOnly、SameSite 属性。常驻容器自动重启，单容器日志最多 5 个文件，每个 10 MB。迁移和环境检查为一次性任务。

## 账号与用量

- 负责人或管理员在「店铺与渠道」重置密码。管理员不能管理负责人。重置后全部旧会话失效，临时密码只返回一次，页面 60 秒后隐藏，登录必须改密。登录按来源和邮箱分别限制为每分钟 30 次与 10 次。Redis 不可用时退回单进程计数。
- 两个工作区共享企业额度。按当前店铺时区换日和换月。文本按渠道调用次数计，棚拍每次申请一张。看板展示各类模型当前模式的本月用量，模拟和真实调用分开。负责人和管理员可见团队明细，其他岗位只见自己的明细。单价用人民币，按调用时的配置估算，不追溯补价。估算缺项时不显示总金额。
- 额度耗尽返回 `429 ai_quota_exceeded`。在审计中核对上限、剩余量与申请量。外发结果不明仍占用额度，进程中断留下的预占会计入当期。先核对供应商回执再决定是否调整上限。金额为估算值，实际扣费以供应商账单为准。

## 备份与定时执行

在项目外准备加密的专用备份目录，只授权备份账号访问。将其绝对路径设置为该账号环境变量 `FTW_BACKUP_ROOT` 或显式传入 `-BackupRoot`。目标目录须允许 Docker 挂载读写，生产 API 镜像需已构建。先手动运行一次。

```powershell
.\deploy\backup.ps1 -BackupRoot $env:FTW_BACKUP_ROOT -RetentionDays 14
```

在 Windows 任务计划程序创建每天低峰执行的任务，使用有 Docker 权限的专用账号，程序为 `powershell.exe`，参数为 `-NoProfile -NonInteractive -File "<项目绝对路径>\deploy\backup.ps1"`。设置已有实例运行时不启动新实例，核对退出码和最近一次成功时间。主机需保持 Docker 引擎可用。定期复制到受限的异地存储，并独立保存可信校验清单。

脚本先导出 PostgreSQL 自定义压缩归档，再通过现有 API 镜像的 S3 客户端保存私有桶的当前对象、内容类型和索引。成功校验后发布快照目录并按保留期清理旧快照。失败保留 `.partial` 目录供核查。数据库和桶没有跨服务原子快照，严格一致的交接需先停写。归档不含 Redis、环境密钥、对象历史版本、桶策略或证书，恢复时使用私有桶。

## 恢复

仅恢复可信来源、与目标应用版本匹配的快照。SHA-256 用于检测损坏，不能证明来源。先在隔离环境演练，将选定目录的绝对路径放入 `FTW_SNAPSHOT`。

```powershell
.\deploy\restore.ps1 -Snapshot $env:FTW_SNAPSHOT -DryRun
docker @prod stop caddy web api worker
.\deploy\backup.ps1
.\deploy\restore.ps1 -Snapshot $env:FTW_SNAPSHOT
```

预演仅检查本地文件集合、摘要、归档头及对象索引。实际恢复须保留 PostgreSQL 和 MinIO 运行，停止其他写入，核对目标并输入 `RESTORE FTW`。脚本读取归档目录，补齐桶内缺失对象并校验，同名异内容立即停止，不删除多余对象。随后用 PostgreSQL 单事务恢复并吊销历史会话。任一步失败都保持停服，核实报错与恢复前快照，不要带着旧会话或未核对的任务直接启动。

核对数据库、桶权限、独立保存的加密密钥、成员权限和待发布队列，防止恢复旧任务后重复发布。可先用模拟模式启动 API 和 Web 核验，确认延期任务与外部回执后再启动 worker。恢复原服务用 `docker @prod up -d`。禁止对生产卷执行 `down -v`。

配置依据见 [Compose 合并规则](https://docs.docker.com/reference/compose-file/merge/)、[Caddy 反代](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)、[请求大小限制](https://caddyserver.com/docs/caddyfile/directives/request_body) 和 [PostgreSQL 恢复选项](https://www.postgresql.org/docs/17/app-pgrestore.html)。

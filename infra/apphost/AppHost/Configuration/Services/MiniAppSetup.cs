using System.Security.Cryptography;
using AppHost.Configuration.Extensions;
using AppHost.Configuration.Publish;
using AppHost.Configuration.Topology;
using Aspire.Hosting.Kubernetes.Resources;

namespace AppHost.Configuration.Services;

/// <summary>
/// HTTP-граница Mini App Rewind 2026 (ADR-090, A1-А): отдельный workload
/// <c>mini-app</c> из общего образа <c>apps/hub-bot</c>, отдельная команда
/// <c>node dist/src/mini-app/main.js</c> без long polling, grammY и NATS.
/// Минимальный caller <c>mini-app</c> ходит только в read-only
/// <c>IdentityService.CheckHubAccess</c>; внешний файловый Secret снимка
/// монтируется read-only, hash ревизии едет аннотацией pod template.
/// </summary>
internal static class MiniAppSetup
{
    // Порт HTTP-границы; Service чарта и правило cloudflared держат его же.
    internal const int ContainerHttpPort = 8080;
    internal const string HealthPath = "/health";

    // Внешний Secret снимка создаёт ops вне Helm values и истории релизов
    // (ADR-090, A4); чарт его только читает как volume.
    internal const string SnapshotSecretName = "mini-app-rewind-snapshot";
    internal const string SnapshotSecretKey = "snapshot.json";
    internal const string SnapshotMountPath = "/etc/mini-app/rewind";
    internal const string SnapshotPath = $"{SnapshotMountPath}/{SnapshotSecretKey}";
    internal const string SnapshotRevisionAnnotation = "rewind.solguficky/snapshot-revision";

    internal const string SnapshotPathVariable = "REWIND_SNAPSHOT_PATH";
    internal const string SnapshotRevisionVariable = "REWIND_SNAPSHOT_REVISION";
    internal const string InitDataKeyVariable = "REWIND_INIT_DATA_KEY";
    internal const string InitDataKeyParameter = "rewind-init-data-key";
    internal const string SnapshotRevisionParameter = "rewind-snapshot-revision";

    /// <summary>Локальная настройка производного ключа проверки initData.</summary>
    internal const string InitDataKeyConfigKey = "Rewind:InitDataKey";

    private const string Entrypoint = "dist/src/mini-app/main.js";
    private const string SnapshotFixtureRelative = "fixtures/rewind/snapshot.synthetic.json";

    // Лимит 128 Mi — запас в квоте stage 1424 Mi (ADR-090, A1-А); пробы:
    // startup — TCP на порт, readiness и liveness спрашивают /health по HTTP.
    private static readonly ClusterWorkload Cluster = new(
        RunAsUser: 1000,
        CpuRequest: "10m",
        MemoryRequest: "32Mi",
        CpuLimit: "200m",
        MemoryLimit: "128Mi",
        Probe: new HttpProbe(ContainerHttpPort, HealthPath, LivenessPath: HealthPath),
        ImageOf: AppHostNames.Resources.HubBot,
        Switched: true);

    private const string SnapshotRevisionPattern = "^[0-9a-f]{64}$";

    // При включённом workload ревизия снимка обязана быть SHA-256 (64 hex):
    // пустое или битое значение иначе дало бы под без переката/с чужим
    // хешем. При enabled.mini_app: false аннотация может оставаться пустой.
    internal const string SnapshotRevisionAnnotationTemplate =
        "{{ if eq (toString (dig `enabled` `mini_app` false .Values.AsMap)) `true` }}"
        + "{{ if not (regexMatch `" + SnapshotRevisionPattern + "` (trim (toString .Values.config.mini_app.rewind_snapshot_revision))) }}"
        + "{{ fail `mini-app rewind_snapshot_revision must be 64 lowercase hex characters` }}{{ end }}{{ end }}"
        + "{{ printf `%q` (trim (toString .Values.config.mini_app.rewind_snapshot_revision)) }}";

    /// <summary>
    /// Локальный профиль <c>mini-app</c>: собранный <c>dist</c> пакета под
    /// <c>node</c>, отдельный процесс без поллера; снимок — синтетическая
    /// фикстура репозитория. Ключ проверки initData по умолчанию случайный:
    /// для ручной проверки с настоящим Telegram его задают настройкой
    /// <c>Rewind:InitDataKey</c>.
    /// </summary>
    public static IResourceBuilder<ExecutableResource> Configure(ServiceGraphContext context)
    {
        var appDirectory = RepositoryPaths.App(context.Builder, "hub-bot");
        var snapshotPath = Path.Combine(appDirectory, SnapshotFixtureRelative);
        var configuredKey = context.Builder.Configuration[InitDataKeyConfigKey]?.Trim();
        var initDataKey = string.IsNullOrEmpty(configuredKey)
            ? Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant()
            : configuredKey;
        var keyParameter = context.Builder.AddParameter(InitDataKeyParameter, initDataKey, secret: true);

        var process = context.Builder
            .AddExecutable(
                AppHostNames.Resources.MiniApp,
                "node",
                appDirectory,
                Entrypoint)
            .WithHttpEndpoint(name: AppHostNames.Endpoints.Http, env: "MINI_APP_PORT")
            .WithHttpHealthCheck(HealthPath, endpointName: AppHostNames.Endpoints.Http)
            .WaitForCompletion(BotBuild.For(context.Builder));

        return Wire(context, process)
            .WithEnvironment(SnapshotPathVariable, snapshotPath)
            .WithEnvironment(InitDataKeyVariable, keyParameter)
            .WithEnvironment(SnapshotRevisionVariable, "local");
    }

    /// <summary>
    /// В чарте Mini App берёт общий образ бота хаба (ADR-090, A1-А), но
    /// запускает собственную команду без long polling. Секрет снимка и
    /// ревизия приходят из внешнего Secret и values среды; самого Secret в
    /// чарте нет, его создаёт ops вне истории релизов.
    /// </summary>
    public static IResourceBuilder<ContainerResource> Publish(ServiceGraphContext context)
    {
        var initDataKey = context.Builder.AddParameter(InitDataKeyParameter, secret: true);
        var snapshotRevision = context.Builder.AddParameter(SnapshotRevisionParameter);

        var miniApp = context.Builder
            .AddContainer(AppHostNames.Resources.MiniApp, AppHostNames.Resources.HubBot)
            .WithEntrypoint("node")
            .WithArgs(Entrypoint)
            .WithHttpEndpoint(targetPort: ContainerHttpPort, name: AppHostNames.Endpoints.Http);

        return Wire(context, miniApp)
            .WithEnvironment(SnapshotPathVariable, SnapshotPath)
            .WithEnvironment(InitDataKeyVariable, initDataKey)
            .WithEnvironment(SnapshotRevisionVariable, snapshotRevision)
            .AsClusterWorkload(Cluster)
            .PublishAsKubernetesService(kubernetes =>
            {
                var pod = kubernetes.Workload.PodTemplate;
                pod.Metadata.Annotations[SnapshotRevisionAnnotation] =
                    SnapshotRevisionAnnotationTemplate;
                pod.Spec.Volumes.Add(new VolumeV1
                {
                    Name = "rewind-snapshot",
                    Secret = new SecretVolumeSourceV1 { SecretName = SnapshotSecretName },
                });
                foreach (var container in pod.Spec.Containers)
                {
                    container.VolumeMounts.Add(new VolumeMountV1
                    {
                        Name = "rewind-snapshot",
                        MountPath = SnapshotMountPath,
                        ReadOnly = true,
                    });
                }
            });
    }

    private static IResourceBuilder<T> Wire<T>(
        ServiceGraphContext context,
        IResourceBuilder<T> miniApp)
        where T : IResourceWithEnvironment, IResourceWithWaitSupport, IResourceWithEndpoints
    {
        return miniApp
            // Токен вызывающего mini-app — тот же параметр, что Identity
            // принимает в IDENTITY_CALLER_TOKEN_MINI_APP.
            .WithServiceToken(context)
            .BindEndpoint(
                context,
                AppHostNames.Resources.Identity,
                AppHostNames.Endpoints.Grpc,
                "IDENTITY_GRPC_URL");
    }
}

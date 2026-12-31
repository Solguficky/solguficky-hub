using AppHost.Configuration.Extensions;
using AppHost.Configuration.Infrastructure;
using AppHost.Configuration.Publish;
using AppHost.Configuration.Topology;

namespace AppHost.Configuration.Services;

internal static class IdentitySetup
{
    // Порт, который открывает Containerfile (EXPOSE 50051).
    private const int ContainerGrpcPort = 50051;

    private static readonly ClusterWorkload Cluster = new(
        RunAsUser: 1000,
        CpuRequest: "50m",
        MemoryRequest: "64Mi",
        CpuLimit: "500m",
        MemoryLimit: "128Mi",
        Probe: new GrpcProbe(ContainerGrpcPort, AppHostNames.Readiness.Identity));

    public static IResourceBuilder<ExecutableResource> Configure(ServiceGraphContext context)
    {
        var repositoryRoot = RepositoryPaths.Root(context.Builder);
        var identityPath = RepositoryPaths.App(context.Builder, "identity");
        var binary = Path.Combine(
            identityPath,
            "bin",
            OperatingSystem.IsWindows() ? "identity.exe" : "identity");

        // Кодогенерация и сборка принадлежат этому setup, а не графу: в depends
        // они не попадают и профиль их не перечисляет.
        var proto = context.Builder.AddExecutable(
            "identity-proto",
            "buf",
            repositoryRoot,
            "generate",
            "--template",
            "apps/identity/buf.gen.yaml");

        // Identity запускается готовым бинарником: `go run` не пересылает
        // дочернему процессу SIGTERM, которым DCP останавливает ресурс, поэтому
        // graceful shutdown в main.go недостижим, а процесс остаётся жить с
        // занятым портом и открытым пулом PostgreSQL.
        var build = context.Builder
            .AddExecutable("identity-build", "go", identityPath, "build", "-o", binary, "./cmd/identity")
            .WaitForCompletion(proto);

        var identity = context.Builder
            .AddExecutable(AppHostNames.Resources.Identity, binary, identityPath)
            .WithEndpoint(scheme: "http", name: AppHostNames.Endpoints.Grpc, env: "ASPIRE_IDENTITY_GRPC_PORT")
            .WaitForCompletion(build);

        proto.WithParentRelationship(identity);
        build.WithParentRelationship(identity);

        return Wire(context, identity);
    }

    /// <summary>
    /// В чарте Identity — образ по его Containerfile из корня репозитория:
    /// кодогенерации нужен <c>contracts/proto</c> (ADR-055). Образ собирает CI,
    /// узлов proto и build в публикации нет.
    /// </summary>
    public static IResourceBuilder<ContainerResource> Publish(ServiceGraphContext context)
    {
        // Принимает ли очередь сообщества заявки (дополнение ADR-060 от
        // 2026-10-25, PER-739) — свойство среды. В чарте значение «открыта»:
        // забытый ключ в values оставляет прежнее поведение, а `closed` values
        // среды кладут своим значением, и в хаб пускает только белый список.
        // Иное значение роняет старт Identity с именем переменной.
        var communityQueue = context.Builder.AddParameter("identity-community-queue", "open", publishValueAsDefault: true);

        var identity = context.Builder
            .AddDockerfile(
                AppHostNames.Resources.Identity,
                RepositoryPaths.Root(context.Builder),
                "apps/identity/Containerfile")
            .WithEndpoint(targetPort: ContainerGrpcPort, scheme: "http", name: AppHostNames.Endpoints.Grpc);

        return Wire(context, identity)
            .WithEnvironment("IDENTITY_COMMUNITY_QUEUE", communityQueue)
            .ExportsTelemetryToCollector()
            .AsClusterWorkload(Cluster);
    }

    private static IResourceBuilder<T> Wire<T>(ServiceGraphContext context, IResourceBuilder<T> identity)
        where T : IResourceWithEnvironment, IResourceWithWaitSupport, IResourceWithEndpoints
    {
        var maintainerToken = context.Builder.AddParameter("identity-maintainer-token", secret: true);
        var grpc = identity.GetEndpoint(AppHostNames.Endpoints.Grpc);

        return identity
            .WithEnvironment("IDENTITY_MAINTAINER_TOKEN", maintainerToken)
            // Identity — ещё и вызывающий: перед ником в карточке он спрашивает
            // Meetups (ConfirmMeetupContact, ADR-076, п. 10). Адрес Meetups кладёт
            // MeetupsSetup: Meetups уже ждёт Identity, и ожидание в обе стороны
            // было бы циклом.
            .WithServiceToken(context)
            // Вызывающие по колонке Caller в integration.md (ADR-056).
            .AcceptCallers(
                context,
                AppHostNames.Resources.HubBot,
                AppHostNames.Resources.AuctionBot,
                AppHostNames.Resources.SupportBot,
                AppHostNames.Resources.Meetups,
                AppHostNames.Resources.Notifications,
                AppHostNames.Resources.Auction,
                // Минимальный вызывающий HTTP-границы Mini App (ADR-090): его
                // токен обязателен на старте Identity даже при выключенном
                // workload mini-app, и метод у него только CheckHubAccess.
                AppHostNames.Resources.MiniApp)
            // Проект .NET получает OTLP-переменные сам, исполняемый файл — только
            // так. Без них логи Identity не попадают в Structured logs, и фильтр
            // по request_id теряет звено цепочки.
            .WithOtlpExporter()
            .BindConnection<T, IResourceWithConnectionString>(
                context,
                AppHostNames.Resources.IdentityDb,
                "IDENTITY_DATABASE_URL",
                PostgresConnection.Uri)
            // Адрес шины для релея outbox. Узла nats в запуске нет — bind молчит,
            // и Identity поднимается без релея: события копятся в outbox и уйдут,
            // когда адрес появится. WaitFor внутри bind ждёт и применения
            // топологии JetStream (NatsSetup), поэтому первая публикация не
            // встречает отсутствующий стрим.
            .BindConnection<T, IResourceWithConnectionString>(
                context,
                AppHostNames.Resources.Nats,
                "IDENTITY_NATS_URL",
                nats => ReferenceExpression.Create($"{nats.Resource.ConnectionStringExpression}"))
            .WithEnvironment(
                "IDENTITY_GRPC_ADDR",
                ReferenceExpression.Create($":{grpc.Property(EndpointProperty.TargetPort)}"))
            .WithGrpcHealthProbe(AppHostNames.Endpoints.Grpc, AppHostNames.Readiness.Identity);
    }
}

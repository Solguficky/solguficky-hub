using AppHost.Configuration.Extensions;
using AppHost.Configuration.Publish;
using AppHost.Configuration.Topology;

namespace AppHost.Configuration.Services;

internal static class HubBotSetup
{
    /// <summary>
    /// Имя бота аукциона без «@» (PER-441): экран каналов прихода собирает по
    /// нему вторую ссылку <c>s_&lt;код&gt;</c>. Бот хаба не знает его сам — getMe
    /// по чужому токену дал бы ему чужой секрет. Не секрет и не параметр Aspire:
    /// пустой параметр дашборд спросил бы после старта, а без значения экран
    /// отдаёт только ссылку в бот хаба. Задаётся user-secrets AppHost или переменной
    /// <c>HubBot__AuctionBotUsername</c>.
    /// </summary>
    internal const string AuctionBotUsernameKey = "HubBot:AuctionBotUsername";

    /// <summary>
    /// Токен вызывающего в переменной пакета ботов, а не узла: оба процесса —
    /// один код и читают одно имя. Значение у каждого узла своё (ADR-056).
    /// </summary>
    internal const string BotServiceTokenVariable = "BOT_SERVICE_TOKEN";

    // Проб нет: у бота нет ни порта, ни health-эндпоинта, а exec-проба «процесс
    // жив» дала бы сигнал, которому нельзя верить. Остаётся рестарт по выходу.
    private static readonly ClusterWorkload Cluster = new(
        RunAsUser: 1000,
        CpuRequest: "50m",
        MemoryRequest: "128Mi",
        CpuLimit: "500m",
        MemoryLimit: "256Mi",
        Probe: null);

    public static IResourceBuilder<IResourceWithEnvironment> Configure(ServiceGraphContext context) =>
        Wire(
            context,
            TelegramEnvironment.Resolve(context.Builder.Configuration),
            SupportBotLink.Local(context.Builder.Configuration),
            BotMediaChannel.Local(context.Builder.Configuration),
            BotHallLinks.Local(context.Builder.Configuration),
            HubBotCommunityChat.Local(context.Builder.Configuration),
            HubRewind.Local(context.Builder.Configuration),
            BotBuild.Process(context.Builder, AppHostNames.Resources.HubBot));

    /// <summary>
    /// В чарте бот — образ по его Containerfile из корня репозитория, а не
    /// контейнер, который Aspire сгенерировал бы из <c>AddJavaScriptApp</c> сам:
    /// кодогенерации бота нужен <c>contracts/proto</c> (ADR-055).
    /// </summary>
    public static IResourceBuilder<ContainerResource> Publish(ServiceGraphContext context) =>
        Wire(
                context,
                TelegramEnvironment.Production,
                SupportBotLink.Published(context.Builder),
                BotMediaChannel.Published(context.Builder),
                BotHallLinks.Published(context.Builder),
                HubBotCommunityChat.Published(context.Builder),
                HubRewind.Published(context.Builder),
                context.Builder.AddDockerfile(
                    AppHostNames.Resources.HubBot,
                    RepositoryPaths.Root(context.Builder),
                    "apps/hub-bot/Containerfile"))
            .ExportsTelemetryToCollector()
            .AsClusterWorkload(Cluster);

    private static IResourceBuilder<T> Wire<T>(
        ServiceGraphContext context,
        TelegramEnvironment environment,
        SupportBotLink? support,
        BotMediaChannel? media,
        BotHallLinks? hall,
        HubBotCommunityChat? community,
        HubRewind rewind,
        IResourceBuilder<T> bot)
        where T : IResourceWithEnvironment, IResourceWithWaitSupport
    {
        // Секрет объявляется только когда профиль владеет ботом: профиль без него
        // не спрашивает токен и не требует Node-toolchain. Имя параметра приходит
        // от среды, поэтому прогон спрашивает ровно один токен — тот, которым
        // ходит в выбранный Telegram.
        var token = context.Builder.AddParameter(environment.TokenParameter, secret: true);

        // Форму значения проверяет сам бот на старте: AppHost передаёт его как есть.
        var auctionBotUsername = context.Builder.Configuration[AuctionBotUsernameKey]?.Trim();
        if (!string.IsNullOrEmpty(auctionBotUsername))
        {
            bot.WithEnvironment("BOT_AUCTION_BOT_USERNAME", auctionBotUsername);
        }

        // Вход в бот поддержки из «Помощи» и ожидания допуска (ADR-068, п. 2).
        support?.Username(bot);

        // Своё фото объявления — пост канала медиа (дополнение ADR-057 от 2026-10-27).
        media?.ChannelId(bot);

        // Экран зала и стрим: кнопки-ссылки под карточкой лота (PER-825).
        hall?.Urls(bot);

        // Чат сообщества: допуск групп и невидимые команды (ADR-078, п. 2).
        community?.ChatId(bot);

        // Вход в Mini App Rewind: сезонный блок, кнопка и `/rewind` (PER-952).
        rewind.Url(bot);

        return bot
            // Один пакет на три бота (ADR-064, п. 18): поверхность — параметр
            // процесса, переменные у ботов общие, а значения свои.
            .WithEnvironment("BOT_SURFACE", "hub")
            .WithEnvironment("BOT_TOKEN", token)
            // Не путать с токеном Bot API выше: этим бот доказывает себя
            // Identity, Meetups и Notifications (ADR-056).
            .WithServiceToken(context, BotServiceTokenVariable)
            .WithEnvironment("BOT_ENVIRONMENT", environment.Value)
            // Бот показывает назначенный момент публикации в поясе сообщества,
            // а Meetups отдаёт его мгновением UTC. Значение общее с Meetups
            // (CommunityTime): разные пояса у двух сервисов дали бы карточку,
            // которая врёт о времени публикации на разницу поясов.
            .WithEnvironment("BOT_COMMUNITY_TIME_ZONE", CommunityTime.Zone)
            .BindEndpoint(context, AppHostNames.Resources.Identity, "grpc", "IDENTITY_GRPC_URL")
            .BindEndpoint(context, AppHostNames.Resources.Meetups, "grpc", "MEETUPS_GRPC_URL")
            .BindEndpoint(context, AppHostNames.Resources.Notifications, "grpc", "NOTIFICATIONS_GRPC_URL")
            // Аукцион у сходки (PER-307): вход и включение на карточке, лента
            // и лот через общий пакет. Auction принимает бота хаба по его же
            // токену вызывающего (AuctionSetup.AcceptCallers).
            .BindEndpoint(context, AppHostNames.Resources.Auction, AppHostNames.Endpoints.Grpc, "AUCTION_GRPC_URL")
            .BindEndpoint(context, AppHostNames.Resources.Achievements, AppHostNames.Endpoints.Grpc, "ACHIEVEMENTS_GRPC_URL")
            // Второй вход бота — адресные факты Notifications. WaitFor(nats)
            // внутри BindConnection ждёт и применения топологии: durable и
            // bucket журнала заводит AppHost, а бот без них не стартует.
            .BindConnection<T, IResourceWithConnectionString>(
                context,
                AppHostNames.Resources.Nats,
                "BOT_NATS_URL",
                nats => ReferenceExpression.Create($"{nats.Resource.ConnectionStringExpression}"));
    }
}

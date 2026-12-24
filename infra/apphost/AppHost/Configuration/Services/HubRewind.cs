using Microsoft.Extensions.Configuration;

namespace AppHost.Configuration.Services;

/// <summary>
/// Сезонный вход в Mini App Rewind 2026 (PER-950, PER-952): необязательный
/// полный HTTPS-адрес маршрута <c>/app/rewind/</c>. С ним бот хаба ставит
/// сезонный блок и кнопку «🎁 Распаковка 2026» в меню и открывает экран
/// команды <c>/rewind</c>; без него вход выключен, а бот стартует как прежде.
/// Форму адреса (HTTPS, путь, публичный хост, без query и fragment) проверяет
/// сам бот на старте: AppHost передаёт значение как есть. Локально адрес —
/// настройка <c>Rewind:Url</c>, а не параметр Aspire: пустой параметр дашборд
/// спросил бы, и бот ждал бы ввода. В чарте это параметр <c>bot-rewind-url</c>
/// без значения только у бота хаба: values среды кладут
/// <c>config.hub_bot.bot_rewind_url</c>.
/// </summary>
internal sealed class HubRewind
{
    /// <summary>Задаётся user-secrets AppHost или переменной <c>Rewind__Url</c>.</summary>
    internal const string UrlKey = "Rewind:Url";

    internal const string UrlParameter = "bot-rewind-url";

    internal const string UrlVariable = "BOT_REWIND_URL";

    private readonly string? url;
    private readonly IResourceBuilder<ParameterResource>? parameter;

    private HubRewind(
        string? url,
        IResourceBuilder<ParameterResource>? parameter)
    {
        this.url = url;
        this.parameter = parameter;
    }

    /// <summary>Локальный запуск: адрес из настройки, без неё переменной нет.</summary>
    public static HubRewind Local(IConfiguration configuration)
    {
        var url = configuration[UrlKey]?.Trim();
        return new HubRewind(string.IsNullOrEmpty(url) ? null : url, null);
    }

    /// <summary>Чарт: параметр без значения, его кладут values среды.</summary>
    public static HubRewind Published(IDistributedApplicationBuilder builder) =>
        new(null, builder.AddParameter(UrlParameter));

    public IResourceBuilder<T> Url<T>(IResourceBuilder<T> bot)
        where T : IResourceWithEnvironment
    {
        if (parameter is not null)
        {
            return bot.WithEnvironment(UrlVariable, parameter);
        }

        return url is null ? bot : bot.WithEnvironment(UrlVariable, url);
    }
}

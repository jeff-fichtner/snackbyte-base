using Microsoft.AspNetCore.Http.Features;

namespace Api;

/// <summary>
/// Routes a request that has neither a body nor a <c>Content-Type</c> to the endpoint mapped at its
/// path, so one whose body is optional runs, and one whose body is not says it is missing.
/// </summary>
/// <remarks>
/// Routing prefers an endpoint that takes any media type for a request that names none, and the
/// fallbacks are such endpoints: they would get it ahead of an endpoint that takes JSON. Such a request
/// is routed as JSON, and the header is gone again before anything in <c>Program.cs</c> reads it.
/// </remarks>
public static class NoBody
{
    private static readonly object RoutedAsJson = new();

    public static IServiceCollection AddNoBodyRouting(this IServiceCollection services)
    {
        return services.AddSingleton<IStartupFilter, AheadOfRouting>();
    }

    public static void UseNoBodyRouting(this IApplicationBuilder app)
    {
        app.Use((context, next) =>
        {
            if (context.Items.Remove(RoutedAsJson))
            {
                context.Request.Headers.Remove("Content-Type");
            }

            return next(context);
        });
    }

    /// <summary>
    /// The app adds routing by itself, ahead of all that <c>Program.cs</c> adds, and authorization
    /// right behind it. A filter goes before both and leaves them in that order.
    /// </summary>
    private sealed class AheadOfRouting : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
        {
            return app =>
            {
                app.Use(RouteAsJson);
                next(app);
            };
        }

        private static Task RouteAsJson(HttpContext context, RequestDelegate next)
        {
            var canHaveBody = context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody ?? true;
            if (!canHaveBody && string.IsNullOrEmpty(context.Request.ContentType))
            {
                context.Request.ContentType = "application/json";
                context.Items[RoutedAsJson] = true;
            }

            return next(context);
        }
    }
}

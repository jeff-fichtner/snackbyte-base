using Api;

var builder = WebApplication.CreateBuilder(args);

// The platform says which port to listen on (Cloud Run injects PORT); see Port for the rule.
builder.WebHost.UseUrls($"http://0.0.0.0:{Port.Read(Environment.GetEnvironmentVariable("PORT"))}");

// Resolved now, not on first use, so a build for an environment the manifest does not list stops
// the server at startup instead of on its first request.
builder.Services.AddSingleton(AppEnvironment.FromBuild());
builder.Services.AddRefusedInput();
builder.Services.AddNoBodyRouting();

var app = builder.Build();

// Takes back what AddNoBodyRouting set for routing alone, so nothing below sees it.
app.UseNoBodyRouting();

// A non-public environment (e.g. staging) serves exactly like production but must not be indexed
// by search engines, or it competes with production as duplicate content. Registered ahead of the
// static files and the endpoints, so it covers every response.
app.Use(async (context, next) =>
{
    if (context.RequestServices.GetRequiredService<AppEnvironment>().Noindex)
    {
        context.Response.Headers["X-Robots-Tag"] = "noindex";
    }

    await next(context);
});

// Input an endpoint cannot take is answered with the { error } body every other error has.
app.UseRefusedInput();

app.MapGet("/api/health", Health.Get);
app.MapGet("/api/version", (AppEnvironment environment, IHostEnvironment host) =>
    VersionInfo.Read(environment, host, Environment.GetEnvironmentVariable));

// An API path no endpoint answers is a 404, not the web page, so an API client gets an error it can
// act on rather than HTML. One an endpoint does answer, but not for the body's media type, is a 415.
app.MapFallback("/api/{**path}", (HttpContext context) =>
    RefusedMediaType.Find(context) ?? Results.NotFound(new { error = "Not found" }));

// The built web app, placed in wwwroot beside the published server. Any other path that is not a
// file or a route gets index.html, so client-side routing works.
app.UseStaticFiles();
app.MapFallbackToFile("index.html");

app.Run();

/// <summary>Lets the test project start the app with WebApplicationFactory&lt;Program&gt;.</summary>
public partial class Program
{
}

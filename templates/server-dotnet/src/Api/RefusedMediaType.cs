using System.Globalization;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.AspNetCore.Routing.Template;
using Microsoft.Net.Http.Headers;

namespace Api;

/// <summary>
/// Answers a body sent as a media type its endpoint does not take, with a 415 that names the ones it
/// does: <c>{ "error": "body: Content-Type should be application/json" }</c>.
/// </summary>
/// <remarks>
/// Routing leaves such an endpoint out, so the request reaches the fallback as if nothing were mapped
/// at its path. The fallback asks here whether something is.
/// </remarks>
public static class RefusedMediaType
{
    /// <summary>The answer, or null when no endpoint takes the request's host, path and method.</summary>
    public static IResult? Find(HttpContext context)
    {
        var taken = context.RequestServices.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .Where(endpoint => TakesMethod(endpoint, context.Request.Method)
                && TakesHost(endpoint, context.Request)
                && TakesPath(endpoint.RoutePattern, context))
            .SelectMany(endpoint => endpoint.Metadata.GetMetadata<IAcceptsMetadata>()?.ContentTypes ?? [])
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        // An endpoint that takes the media type was left out for a reason of its own, not for that.
        var isTaken = MediaTypeHeaderValue.TryParse(context.Request.ContentType, out var sent)
            && taken.Any(mediaType => sent.IsSubsetOf(MediaTypeHeaderValue.Parse(mediaType)));
        if (taken.Count == 0 || isTaken)
        {
            return null;
        }

        var names = taken.Count == 1 ? taken[0] : $"one of {string.Join(", ", taken)}";
        return Results.Json(
            new { error = $"body: Content-Type should be {names}" },
            statusCode: StatusCodes.Status415UnsupportedMediaType);
    }

    private static bool TakesMethod(RouteEndpoint endpoint, string method)
    {
        var methods = endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? [];
        return methods.Count == 0 || methods.Contains(method, StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Whether the endpoint is mapped for the request's host: any, or one that fits what
    /// <c>RequireHost</c> takes (<c>example.com</c>, <c>*.example.com</c>, <c>*:5000</c>).
    /// </summary>
    private static bool TakesHost(RouteEndpoint endpoint, HttpRequest request)
    {
        var host = request.Host.Host;
        var port = request.Host.Port ?? (request.IsHttps ? 443 : 80);
        var hosts = endpoint.Metadata.GetMetadata<IHostMetadata>()?.Hosts ?? [];
        return hosts.Count == 0 || hosts.Any(pattern =>
        {
            var parts = pattern.Split(':');
            var isName = parts[0] is "" or "*"
                || parts[0].Equals(host, StringComparison.OrdinalIgnoreCase)
                || (parts[0].StartsWith("*.", StringComparison.Ordinal) && host.EndsWith(parts[0][1..], StringComparison.OrdinalIgnoreCase));
            return isName && (parts.Length == 1 || parts[1] == "*" || parts[1] == port.ToString(CultureInfo.InvariantCulture));
        });
    }

    /// <summary>Whether the path fits the pattern and the constraints in it (<c>{number:int}</c>).</summary>
    private static bool TakesPath(RoutePattern pattern, HttpContext context)
    {
        var values = new RouteValueDictionary();
        var matcher = new TemplateMatcher(new RouteTemplate(pattern), new RouteValueDictionary(pattern.Defaults));
        if (!matcher.TryMatch(context.Request.Path, values))
        {
            return false;
        }

        var policies = context.RequestServices.GetRequiredService<ParameterPolicyFactory>();
        return pattern.Parameters.All(parameter => parameter.ParameterPolicies
            .Select(policy => policies.Create(parameter, policy))
            .OfType<IRouteConstraint>()
            .All(constraint => constraint.Match(context, null, parameter.Name, values, RouteDirection.IncomingRequest)));
    }
}

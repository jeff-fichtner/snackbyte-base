using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.Extensions.Options;

namespace Api;

/// <summary>
/// Answers input an endpoint's parameters refuse as <c>{ "error": "query.limit: Input should be a
/// valid Int32" }</c>: where the value was sent, the field, and why.
/// </summary>
/// <remarks>
/// The framework stops at the first parameter it cannot fill and says which one, and why, only in the
/// text of its exception, so that text is read here. A text this does not know is answered as it is.
/// The refused value itself is left out, though a reason can quote part of it.
/// </remarks>
public static partial class RefusedInput
{
    /// <summary>Has the framework raise what it refuses, which it otherwise answers with no body.</summary>
    public static IServiceCollection AddRefusedInput(this IServiceCollection services)
    {
        return services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);
    }

    /// <summary>Answers what the endpoints after it refuse, with the status the framework gives it.</summary>
    public static IApplicationBuilder UseRefusedInput(this IApplicationBuilder app)
    {
        return app.Use(async (context, next) =>
        {
            try
            {
                await next(context);
                if (await DescribeUnreadableBody(context) is { } why)
                {
                    await context.Response.WriteAsJsonAsync(new { error = why });
                }
            }
            catch (BadHttpRequestException refusal) when (!context.Response.HasStarted)
            {
                context.Response.StatusCode = refusal.StatusCode;
                await context.Response.WriteAsJsonAsync(new { error = Describe(refusal, context) });
            }
            catch (InvalidOperationException refusal)
                when (!context.Response.HasStarted && UnknownCharset().IsMatch(refusal.Message))
            {
                context.Response.StatusCode = StatusCodes.Status415UnsupportedMediaType;
                await context.Response.WriteAsJsonAsync(new { error = "body: Content-Type should name a known charset" });
            }
        });
    }

    /// <summary>
    /// Why the framework could not read the body for the endpoint, or null when that is not what
    /// happened. It answers a body over the size limit, and a form cut short, with a status alone and
    /// raises nothing, but reading the body again fails the same way. After a body that was read, it
    /// does not fail, so a status the endpoint gave of its own stays as it is.
    /// </summary>
    private static async Task<string?> DescribeUnreadableBody(HttpContext context)
    {
        if (context.Response.HasStarted)
        {
            return null;
        }

        var status = context.Response.StatusCode;
        var isTooLarge = status == StatusCodes.Status413PayloadTooLarge;
        var isForm = context.Request.HasFormContentType;
        if (!(isTooLarge || (isForm && status == StatusCodes.Status400BadRequest))
            || !IsBodyBound(context.GetEndpoint())
            || !IsBodyKnown(context))
        {
            return null;
        }

        try
        {
            if (isForm)
            {
                await context.Request.ReadFormAsync();
            }
            else
            {
                await context.Request.Body.ReadAtLeastAsync(new byte[1], 1, throwOnEndOfStream: false);
            }

            return null;
        }
        catch (BadHttpRequestException refusal)
        {
            return $"body: {refusal.Message}";
        }
        catch (IOException problem)
        {
            // Any other cause is the server's own, such as a full disk, and not the form's.
            return problem.Message.StartsWith("Unexpected end of Stream", StringComparison.Ordinal)
                ? "body: Invalid multipart form: it ends without its closing boundary"
                : null;
        }
    }

    /// <summary>
    /// Whether the body has been read from, or is too large by the length it was sent with. Of any other
    /// body nothing is known: something ahead of the endpoint gave the status, and a first read would
    /// wait for a client that may still be sending. A server that does not say counts as having read it.
    /// </summary>
    private static bool IsBodyKnown(HttpContext context)
    {
        var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
        return limit is null || limit.IsReadOnly || context.Request.ContentLength > limit.MaxRequestBodySize;
    }

    /// <summary>
    /// Whether the framework reads the body into a parameter before the endpoint runs. An endpoint that
    /// takes the request and reads it itself may not have read it, and its answers are its own.
    /// </summary>
    private static bool IsBodyBound(Endpoint? endpoint)
    {
        var bodies = endpoint?.Metadata.GetOrderedMetadata<IAcceptsMetadata>().Select(accepts => accepts.RequestType).ToList() ?? [];
        var parameters = endpoint?.Metadata.GetMetadata<MethodInfo>()?.GetParameters() ?? [];
        return parameters
            .SelectMany(Declarations)
            .Any(declaration => bodies.Contains(declaration.Type)
                || declaration.Type == typeof(IFormFile)
                || declaration.Type == typeof(IFormFileCollection)
                || declaration.Type == typeof(IFormCollection)
                || declaration.Source.GetCustomAttributes(inherit: true).Any(attribute => attribute is IFromBodyMetadata or IFromFormMetadata));
    }

    private static string Describe(BadHttpRequestException refusal, HttpContext context)
    {
        var endpoint = context.GetEndpoint();
        var refusedBody = RefusedBody().Match(refusal.Message);
        if (refusedBody.Success && refusal.InnerException is JsonException problem)
        {
            var body = FindField(endpoint, refusedBody.Groups["name"].Value)?.Type;
            var options = context.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value;
            return DescribeJson(problem, body, options.SerializerOptions);
        }

        if (MissingBody().IsMatch(refusal.Message))
        {
            return "body: Field required";
        }

        var match = RefusedParameter().Match(refusal.Message);
        if (match.Success && FindField(endpoint, match.Groups["name"].Value) is { } field)
        {
            var why = match.Groups["missing"].Success ? "Field required" : DescribeType(field.Type);
            return $"{field.Place}: {why}";
        }

        // A class filled from a form is refused by a type the framework keeps to itself.
        if (refusal.InnerException?.GetType().Name == "FormDataMappingException")
        {
            var formField = RefusedFormField().Match(refusal.Message);
            return formField.Success
                ? $"body.{formField.Groups["name"].Value}: Input has the wrong type"
                : "body: Input has the wrong type";
        }

        var unreadable = UnreadableBody().Match(refusal.Message);
        if (!unreadable.Success)
        {
            return refusal.Message;
        }

        // Why the form was refused, a limit passed or no boundary, is said only by the cause.
        if (refusal.InnerException is InvalidDataException cause)
        {
            return $"body: {cause.Message}";
        }

        return unreadable.Groups["token"].Success ? "body: Invalid anti-forgery token" : $"body: {refusal.Message}";
    }

    private static string DescribeType(Type type)
    {
        // Of a list, it is an item that was refused.
        var item = WithoutNullable(type.GetElementType() ?? type);
        return item.IsEnum
            ? $"Input should be one of {string.Join(", ", Enum.GetNames(item))}"
            : $"Input should be a valid {NameOf(item)}";
    }

    private static Type WithoutNullable(Type type)
    {
        return Nullable.GetUnderlyingType(type) ?? type;
    }

    /// <summary>The type's name without what it is generic over: <c>List</c>, and <c>Int32</c> of a nullable one.</summary>
    private static string NameOf(Type type)
    {
        return WithoutNullable(type).Name.Split('`')[0];
    }

    private static string DescribeJson(JsonException problem, Type? body, JsonSerializerOptions options)
    {
        var why = JsonPosition().Replace(problem.Message, "");

        // The reader's own error is the cause when the body is not JSON, and then no field is to blame.
        if (problem.InnerException is JsonException)
        {
            return $"body: Invalid JSON at line {problem.LineNumber + 1}, byte {problem.BytePositionInLine + 1}: {why}";
        }

        var steps = JsonPathStep()
            .Matches(problem.Path ?? "")
            .Select(step => step.Groups["name"].Value)
            .ToList();
        var place = string.Join('.', steps.Prepend("body"));

        var missing = MissingProperties().Match(why);
        if (missing.Success)
        {
            // The serializer joins the names with the UI culture's list separator: ", " or "; ".
            var names = ListSeparator()
                .Split(missing.Groups["names"].Value)
                .Select(name => $"{place}.{name.Trim('\'')}: Field required");
            return string.Join("; ", names);
        }

        if (!why.StartsWith("The JSON value could not be converted to ", StringComparison.Ordinal))
        {
            return $"{place}: {why}";
        }

        // The type the text names can be the one that holds the field, so the field's own is looked up.
        var type = steps.Aggregate(body, (holder, step) => TypeOf(step, holder, options));
        return type is null
            ? $"{place}: Input has the wrong type"
            : $"{place}: Input should be a valid {NameOf(type)}";
    }

    /// <summary>The type a body holds one step further down: a property's, a list item's or a dictionary value's.</summary>
    private static Type? TypeOf(string step, Type? holder, JsonSerializerOptions options)
    {
        if (holder is null)
        {
            return null;
        }

        var type = WithoutNullable(holder);
        if (!options.TryGetTypeInfo(type, out var shape))
        {
            return null;
        }

        // Of a dictionary, it can be the key that was refused, unless any text is one.
        if (shape.Kind == JsonTypeInfoKind.Dictionary && type.GetGenericArguments().FirstOrDefault() != typeof(string))
        {
            return null;
        }

        return shape.Kind == JsonTypeInfoKind.Object
            ? shape.Properties
                .FirstOrDefault(property => string.Equals(property.Name, step, StringComparison.OrdinalIgnoreCase))
                ?.PropertyType
            : type.GetElementType() ?? type.GetGenericArguments().LastOrDefault();
    }

    /// <summary>
    /// Where the named parameter's value is sent (<c>query.limit</c>) and its type, by the rules the
    /// framework fills parameters by: its attribute, else the route when the route has that name, else
    /// the query string.
    /// </summary>
    private static (string Place, Type Type)? FindField(Endpoint? endpoint, string name)
    {
        var parameters = endpoint?.Metadata.GetMetadata<MethodInfo>()?.GetParameters() ?? [];
        var parameter = parameters.FirstOrDefault(parameter => Declarations(parameter).Any(declaration => declaration.Name == name));
        if (parameter is null)
        {
            return null;
        }

        // A group's property and the constructor parameter that sets it can differ by case.
        var declarations = Declarations(parameter)
            .Where(declaration => string.Equals(declaration.Name, name, StringComparison.OrdinalIgnoreCase))
            .ToList();
        var type = declarations[0].Type;
        var attributes = declarations
            .SelectMany(declaration => declaration.Source.GetCustomAttributes(inherit: true))
            .ToList();
        if (attributes.OfType<IFromRouteMetadata>().FirstOrDefault() is { } route)
        {
            return ($"path.{route.Name ?? name}", type);
        }

        if (attributes.OfType<IFromQueryMetadata>().FirstOrDefault() is { } query)
        {
            return ($"query.{query.Name ?? name}", type);
        }

        if (attributes.OfType<IFromHeaderMetadata>().FirstOrDefault() is { } header)
        {
            return ($"header.{header.Name ?? name}", type);
        }

        if (attributes.OfType<IFromFormMetadata>().FirstOrDefault() is { } form)
        {
            return ($"body.{form.Name ?? name}", type);
        }

        if (type == typeof(IFormFile))
        {
            return ($"body.{name}", type);
        }

        if (type == typeof(IFormCollection) || type == typeof(IFormFileCollection))
        {
            return ("body", type);
        }

        var isInRoute = endpoint is RouteEndpoint { RoutePattern: var pattern } && pattern.GetParameter(name) is not null;
        return (isInRoute ? $"path.{name}" : $"query.{name}", type);
    }

    /// <summary>
    /// The parameter itself, or, for a group taken with <c>[AsParameters]</c>, each member of the group:
    /// a property, and the constructor parameter that can carry its attribute.
    /// </summary>
    private static IEnumerable<(string? Name, Type Type, ICustomAttributeProvider Source)> Declarations(ParameterInfo parameter)
    {
        if (!parameter.IsDefined(typeof(AsParametersAttribute)))
        {
            return [(parameter.Name, parameter.ParameterType, parameter)];
        }

        var group = parameter.ParameterType;
        var properties = group
            .GetProperties()
            .Select(property => ((string?)property.Name, property.PropertyType, (ICustomAttributeProvider)property));
        var arguments = group
            .GetConstructors()
            .SelectMany(constructor => constructor.GetParameters())
            .Select(argument => (argument.Name, argument.ParameterType, (ICustomAttributeProvider)argument));
        return properties.Concat(arguments);
    }

    [GeneratedRegex("^Unable to read the request as JSON because the request content type charset '.*' is not a known encoding\\.$", RegexOptions.Singleline)]
    private static partial Regex UnknownCharset();

    [GeneratedRegex("""^(?:Implicit body inferred for parameter "|Required parameter "[^"]+" was not provided from body\.$)""")]
    private static partial Regex MissingBody();

    [GeneratedRegex("""^Failed to read parameter "[^"]* (?<name>\w+)" from the request body as JSON\.$""")]
    private static partial Regex RefusedBody();

    // The refused value comes first and can hold anything, so the name is what follows the last "for". It
    // can hold a quote too: in a dictionary, it is the key that was sent.
    [GeneratedRegex("^The value '.*' is not valid for '(?<name>.*)'\\.$", RegexOptions.Singleline)]
    private static partial Regex RefusedFormField();

    [GeneratedRegex("""^(?:Failed to read|(?<token>Invalid anti-forgery token found when reading)) parameter "[^"]+" from the request body as form\.$|^Request body too large\.""")]
    private static partial Regex UnreadableBody();

    // The type can hold spaces; the name is the last word in the quotes. The refused value follows, so
    // the text is matched from its start only as far as it is the framework's.
    [GeneratedRegex("""^(?:Failed to bind parameter "[^"]* (?<name>\w+)" from "|(?<missing>Unexpected request without body), failed to bind parameter "[^"]* (?<name>\w+)" |(?<missing>Required parameter) "[^"]* (?<name>\w+)" was not provided from (?:route|query string|header|form|form file)\.$)""")]
    private static partial Regex RefusedParameter();

    [GeneratedRegex(@" (?:Path: .* \| )?LineNumber: \d+ \| BytePositionInLine: \d+\.$", RegexOptions.Singleline)]
    private static partial Regex JsonPosition();

    // $.owner.floor, $.rules[1], and $['on.off'] for a name with a character of the path's own.
    [GeneratedRegex(@"\['(?<name>.*?)'\]|\[(?<name>\d+)\]|\.(?<name>[^.\[]+)", RegexOptions.Singleline)]
    private static partial Regex JsonPathStep();

    [GeneratedRegex("^JSON deserialization for type '.*' was missing required properties(?: including: |, including the following: )(?<names>.*?)\\.?$")]
    private static partial Regex MissingProperties();

    [GeneratedRegex(@"'?\W+? '?")]
    private static partial Regex ListSeparator();
}

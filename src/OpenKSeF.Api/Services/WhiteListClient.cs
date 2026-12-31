using System.Net;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using Microsoft.Extensions.Caching.Memory;
using OpenKSeF.Api.Models;
using OpenKSeF.Domain.Invoicing;

namespace OpenKSeF.Api.Services;

/// <summary>MF white list (wykazpodatnikowvat.mf.gov.pl) NIP search, cached per NIP and day, capped at <see cref="DailyLimit"/> MF calls per Polish day.</summary>
public class WhiteListClient(HttpClient http, IMemoryCache cache, TimeProvider timeProvider, ILogger<WhiteListClient> logger)
{
    public static readonly Uri BaseAddress = new("https://wykazpodatnikowvat.mf.gov.pl/");

    public const int DailyLimit = 100;

    private static readonly TimeSpan CacheDuration = TimeSpan.FromHours(24);

    public async Task<NipLookupResponse?> LookupAsync(string nip, CancellationToken ct)
    {
        var date = IssuedInvoice.PolandDate(timeProvider.GetUtcNow()).ToString("yyyy-MM-dd");
        var key = $"wl:{nip}:{date}";
        if (cache.TryGetValue(key, out NipLookupResponse? cached))
            return cached;

        var calls = cache.GetOrCreate($"wl-quota:{date}", entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(25);
            return new StrongBox<int>();
        })!;
        if (Interlocked.Increment(ref calls.Value) > DailyLimit)
            throw new WhiteListQuotaExceededException();

        var result = await FetchAsync(nip, date, ct);
        cache.Set(key, result, CacheDuration);
        return result;
    }

    private async Task<NipLookupResponse?> FetchAsync(string nip, string date, CancellationToken ct)
    {
        HttpResponseMessage response;
        try
        {
            response = await http.GetAsync($"api/search/nip/{nip}?date={date}", ct);
        }
        catch (Exception ex) when (ex is HttpRequestException || (ex is TaskCanceledException && !ct.IsCancellationRequested))
        {
            logger.LogWarning(ex, "MF white list request failed");
            throw new WhiteListUnavailableException();
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                // MF answers 400 for non-NIP errors too, e.g. WL-196 "database update in progress".
                // WL-112..WL-115 are the NIP errors per MF KOD_Bledu_API v1.6.2 (gov.pl/web/kas/api-wykazu-podatnikow-vat).
                var error = response.StatusCode == HttpStatusCode.BadRequest
                    ? await ReadErrorAsync(response, ct)
                    : null;
                if (error?.Code is "WL-112" or "WL-113" or "WL-114" or "WL-115")
                    throw new WhiteListInvalidNipException();

                logger.LogWarning("MF white list returned {StatusCode} {Code}", (int)response.StatusCode, error?.Code);
                throw new WhiteListUnavailableException();
            }

            var body = await response.Content.ReadFromJsonAsync<SearchResponse>(ct);
            var subject = body?.Result?.Subject;
            if (subject?.Name is null)
                return null;

            var (line1, line2) = SplitAddress(subject.WorkingAddress ?? subject.ResidenceAddress);
            return new NipLookupResponse(nip, subject.Name, line1, line2, subject.StatusVat ?? string.Empty, subject.AccountNumbers ?? []);
        }
    }

    private static (string? Line1, string? Line2) SplitAddress(string? address)
    {
        if (string.IsNullOrWhiteSpace(address))
            return (null, null);

        var comma = address.LastIndexOf(',');
        return comma < 0 ? (address.Trim(), null) : (address[..comma].Trim(), address[(comma + 1)..].Trim());
    }

    private static async Task<ErrorResponse?> ReadErrorAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            return await response.Content.ReadFromJsonAsync<ErrorResponse>(ct);
        }
        catch (Exception ex) when (ex is System.Text.Json.JsonException or NotSupportedException)
        {
            return null;
        }
    }

    private sealed record ErrorResponse(string? Code);

    private sealed record SearchResponse(SearchResult? Result);

    private sealed record SearchResult(Subject? Subject);

    private sealed record Subject(
        string? Name,
        string? StatusVat,
        string? ResidenceAddress,
        string? WorkingAddress,
        IReadOnlyList<string>? AccountNumbers);
}

public sealed class WhiteListUnavailableException : Exception;

public sealed class WhiteListInvalidNipException : Exception;

public sealed class WhiteListQuotaExceededException : Exception;

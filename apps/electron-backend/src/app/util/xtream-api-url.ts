import { normalizeXtreamServerUrl } from '@iptvnator/shared/interfaces';

/** The API endpoint is always `/player_api.php`. */
export function buildXtreamApiUrl(
    url: string,
    params: Record<string, string>
): URL {
    const baseUrl = normalizeXtreamServerUrl(url);
    const apiUrl = new URL(`${baseUrl}/player_api.php`);
    Object.entries(params).forEach(([key, value]) => {
        apiUrl.searchParams.append(
            key,
            key === 'username' || key === 'password' ? value.trim() : value
        );
    });

    return apiUrl;
}

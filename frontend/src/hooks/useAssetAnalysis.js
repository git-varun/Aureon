import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePortfolio } from '@/contexts/PortfolioContext';
import { apiService } from '@/api/apiService';

export const assetAnalysisKey = (symbol, portfolioId) => ['asset-analysis', symbol, portfolioId ?? null];
export const analysisInProgress = status => status === 'queued' || status === 'running';

/** Reads never generate. React Query owns polling, caching, and request state. */
export function useAssetAnalysis(symbol) {
    const { activePortfolioId } = usePortfolio();
    const client = useQueryClient();
    const key = assetAnalysisKey(symbol, activePortfolioId);
    const query = useQuery({
        queryKey: key,
        queryFn: () => apiService.getAITake(symbol, activePortfolioId),
        enabled: !!symbol,
        refetchInterval: q => analysisInProgress(q.state.data?.status) ? 1500 : false,
    });
    const mutation = useMutation({
        mutationFn: ({ ticker, portfolioId }) => apiService.runSingleAI(ticker, portfolioId),
        onSuccess: (result, { ticker, portfolioId }) => {
            const target = assetAnalysisKey(ticker, portfolioId);
            client.setQueryData(target, result);
            client.invalidateQueries({ queryKey: target });
        },
    });
    const scopedMutation = mutation.variables?.ticker === symbol && mutation.variables?.portfolioId === activePortfolioId;
    const pending = (scopedMutation && mutation.isPending) || analysisInProgress(query.data?.status);
    const error = (scopedMutation ? mutation.error : null) || query.error || (query.data?.error ? new Error(query.data.error) : null);
    return {
        data: query.data?.data ?? null,
        history: query.data?.history ?? [],
        warnings: query.data?.warnings ?? [],
        loading: query.isLoading,
        pending,
        error,
        status: query.data?.status ?? 'empty',
        run: () => mutation.mutate({ ticker: symbol, portfolioId: activePortfolioId }),
        refetch: query.refetch,
    };
}

import {useEffect} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';

/** Header, quote panel and Terminal share one dated observation. */
export function useAssetQuote(symbol, synchronizePortfolio = true) {
    const client = useQueryClient();
    const query = useQuery({queryKey:['asset-quote',symbol],queryFn:()=>apiService.getAssetQuote(symbol),enabled:!!symbol,staleTime:30000});
    const asOf = query.data?.last_updated;
    const price = query.data?.price;
    useEffect(()=>{
        if(synchronizePortfolio && asOf && price != null) {
            client.invalidateQueries({queryKey:['portfolio']});
            client.invalidateQueries({queryKey:['assets-batch']});
        }
    },[client,synchronizePortfolio,asOf,price]);
    return query;
}

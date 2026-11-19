import React from 'react';
import {useNavigate} from 'react-router-dom';
import {useApp} from '../store';
import {DecisionUnit} from '../flow';

export const WiredDecisionUnit = ({rec, openModal}) => {
    const navigate=useNavigate();
    const {active, apply, undo} = useApp();
    return (
        <DecisionUnit
            rec={rec}
            activeIds={active}
            onCommit={apply}
            onUndo={undo}
            onResolveConflict={() => navigate('/decisions?tab=recommendations')}
            openModal={openModal}
        />
    );
};

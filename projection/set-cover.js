// 输入机位须按馆方给定的优先顺序排列（数组顺序即优先级）。
// coverageSets[i] 为第 i 个机位可完整覆盖的展品 id 集合。
// 精确求最少机位数；并列时优先保留更早（优先级更高）机位的字典序最小解。
export function minimumCover(coverageSets,blockIds){
  const n=coverageSets.length,m=blockIds.length;
  const indexOf=new Map(blockIds.map((id,i)=>[id,i]));
  const full=(1n<<BigInt(m))-1n;
  const masks=coverageSets.map(ids=>{
    let mask=0n;
    for(const id of ids){
      if(!indexOf.has(id))throw Error(`覆盖集合引用了未知展品 ${id}`);
      mask|=1n<<BigInt(indexOf.get(id));
    }
    return mask;
  });
  const union=masks.reduce((a,b)=>a|b,0n);
  const uncoveredIds=blockIds.filter((_,i)=>!(union&(1n<<BigInt(i))));
  if(union!==full)
    return {feasible:false,status:'infeasible',minimum:null,selected:[],
      uncoveredIds,uncoverableIds:uncoveredIds,coverageByBlock:coverageByBlock(masks,blockIds)};

  // 贪心给出上界，同时作为预算受限时的尽力方案。
  const greedy=greedyPick(masks,full);
  let upper=greedy.length,best=[...greedy];
  // 不可行性下界：贪心每步取最大增益，所需机位数是真实最优的下界。
  const lower=greedyNeed(masks,full);

  function dfs(i,chosen,mask,count){
    if(mask===full){
      if(count<upper||(count===upper&&lexLess(chosen,best))){upper=count;best=[...chosen];}
      return;
    }
    if(i>=n||count>=upper)return;
    // 安全剪枝：剩余机位的并集若也补不齐尚未覆盖的目标，此路无解。
    let tail=0n;
    for(let k=i+1;k<n;k++)tail|=masks[k];
    if((mask|tail)!==full)return;
    dfs(i+1,[...chosen,i],mask|masks[i],count+1); // 先选：保证同规模时字典序最小解先出现
    dfs(i+1,chosen,mask,count);
  }
  dfs(0,[],0n,0);
  // 入选机位始终按输入优先顺序（索引升序）呈现，便于与机位清单回查。
  best.sort((a,b)=>a-b);

  return {feasible:true,status:'optimal',minimum:upper,selected:best,
    uncoveredIds:[],uncoverableIds:[],
    greedySelected:greedy,lowerBound:lower,
    coverageByBlock:coverageByBlock(masks,blockIds)};
}

function greedyPick(masks,full){
  const remaining=new Set(masks.map((_,i)=>i)),chosen=[];let covered=0n;
  while(covered!==full){
    let best=-1,bestGain=0;
    for(const i of remaining){
      const gain=popCount(masks[i]&(full&~covered));
      if(gain>bestGain){bestGain=gain;best=i;}
    }
    if(best<0)return chosen;
    chosen.push(best);covered|=masks[best];remaining.delete(best);
  }
  return chosen;
}

function greedyNeed(remainingMasks,target){
  let need=0,remaining=target;
  const masks=remainingMasks.filter(m=>m!==0n);
  while(remaining){
    let gain=0,pick=0n;
    for(const mask of masks){
      const g=popCount(mask&remaining);
      if(g>gain){gain=g;pick=mask;}
    }
    if(gain===0)return Number.POSITIVE_INFINITY;
    remaining&=~pick;need++;
  }
  return need;
}

function lexLess(a,b){
  for(let i=0;i<Math.min(a.length,b.length);i++){
    if(a[i]!==b[i])return a[i]<b[i];
  }
  return a.length<b.length;
}

function popCount(big){
  let count=0;
  while(big){big&=big-1n;count++;}
  return count;
}

function coverageByBlock(masks,blockIds){
  return blockIds.map((id,i)=>{
    const cameras=[];
    masks.forEach((mask,k)=>{if(mask&(1n<<BigInt(i)))cameras.push(k);});
    return {blockId:id,cameraIndices:cameras};
  });
}

// 给定预算时的尽力方案：按输入顺序贪心，报告还差几张与仍无覆盖的展品。
export function budgetedPick(coverageSets,blockIds,budget){
  if(!Number.isInteger(budget)||budget<0)throw Error('预算需为非负整数。');
  const result=minimumCover(coverageSets,blockIds);
  if(!result.feasible)
    return {...result,budget,selected:[],shortfall:null,
      uncoveredAtBudget:result.uncoverableIds,withinBudget:false};
  const full=(1n<<BigInt(blockIds.length))-1n;
  const masks=coverageSets.map(ids=>ids.reduce((mask,id)=>mask|(1n<<BigInt(blockIds.indexOf(id))),0n));
  const chosen=greedyPick(masks,full).slice(0,budget);
  let covered=0n;
  for(const i of chosen)covered|=masks[i];
  const uncoveredAtBudget=blockIds.filter((_,i)=>!(covered&(1n<<BigInt(i))));
  return {...result,budget,selected:chosen,
    withinBudget:result.minimum<=budget,
    shortfall:Math.max(0,result.minimum-budget),
    uncoveredAtBudget};
}
